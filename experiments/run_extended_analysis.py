#!/usr/bin/env python3
"""Reproduce extended U.S. lifecycle analyses from Life Wealth Simulator.

Recomputes from scratch and verifies against archived JSON files:
  1. U.S. retirement-age sweep (ages 40-65) and age-55 2x2 Shapley mechanism
     (Section 4.3, Figure 6c-d -> experiments/results/mechanism_results_us.json)
  2. 49 overlapping 50-year U.S. historical windows (1928-2025, real and nominal
     mortgages) + conditional Monte Carlo 95% CIs (Section 4.4, Appendix B
     -> experiments/results/historical_lifecycle_us.json)
  3. Essential living-cost share sweep (50%-100%) under Monte Carlo and 49
     historical windows (Section 4.4, Figure 8
     -> experiments/results/essential_share_results.json)
  4. Sensitivity checks: 60/40 equity-bond mix and Monte Carlo nominal mortgages.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from statistics import mean, median

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from lifewealth.market import history, market_paths
from lifewealth.plan import Plan
from lifewealth.retirement_core import retirement_withdrawal_request

TOL = 0.005
START_AGE = 30
END_AGE = 79
HORIZON = END_AGE - START_AGE + 1
RULES = ("fixed", "percentage", "adaptive")

# Baseline U.S. illustrative household (Table 1)
US_HOUSEHOLD = dict(
    initial_assets=100_000.0,
    salary=60_000.0,
    pension_age=67,
    pension=24_000.0,
    living_costs=30_000.0,
    rent=16_000.0,
    maintenance=3_200.0,
    reserve=0.0,
    buy_age=35,
    home_price=320_000.0,
    down_payment=64_000.0,
    mortgage_rate=0.05,
    mortgage_term=30,
    shock_age=38,
    shock_loss=30_000.0,
)


def annual_payment(principal: float, rate: float, term: int) -> float:
    if rate == 0:
        return principal / term
    return principal * rate / (1.0 - (1.0 + rate) ** (-term))


def build_schedule(
    buy: bool,
    tau: int,
    *,
    deflators: np.ndarray | None = None,
    shock: bool = True,
):
    """Build annual cash-flow schedule from age 30 to 79."""
    h = US_HOUSEHOLD
    pay = annual_payment(h["home_price"] - h["down_payment"], h["mortgage_rate"], h["mortgage_term"])
    debt = 0.0
    pension_age = max(h["pension_age"], tau)
    rows = []
    for idx in range(HORIZON):
        age = START_AGE + idx
        buys_today = buy and age == h["buy_age"]
        owns = buy and age >= h["buy_age"]
        if buys_today:
            debt = h["home_price"] - h["down_payment"]
        owed = debt * (1.0 + h["mortgage_rate"])
        mortgage = min(owed, pay)
        debt = owed - mortgage
        if deflators is not None and mortgage > 0.0:
            mortgage = mortgage / float(deflators[idx])

        income = h["salary"] if age < tau else 0.0
        income_loss = min(income, h["shock_loss"]) if (shock and age == h["shock_age"]) else 0.0
        pension = h["pension"] if age >= pension_age else 0.0
        living = h["living_costs"]
        housing = h["maintenance"] if owns else h["rent"]
        down = h["down_payment"] if buys_today else 0.0
        net = living + housing + down + mortgage - income + income_loss - pension
        rows.append(
            dict(
                age=age,
                income=income - income_loss + pension,
                living=living,
                housing_rec=housing + mortgage,
                down=down,
                net=net,
            )
        )
    return rows


def run_working_phase(schedule, factors_row: np.ndarray, tau: int) -> float | None:
    """Return opening liquid balance at retirement age tau, or None on pre-retirement shortfall."""
    bal = US_HOUSEHOLD["initial_assets"]
    offset = tau - START_AGE
    for idx in range(offset):
        avail = bal - schedule[idx]["net"]
        if avail < -TOL:
            return None
        bal = max(0.0, avail) * float(factors_row[idx])
    return bal


def replay_retirement(
    rule: str,
    opening_liquid: float,
    ret_schedule,
    ret_factors: np.ndarray,
    essential_share: float,
    reserve: float = 0.0,
):
    """Replay retirement withdrawal rule from opening_liquid on ret_factors."""
    liquid = opening_liquid
    first_budget_gap = None
    coverage = 0.0
    n_years = len(ret_schedule)
    for yr, factor in zip(ret_schedule, ret_factors):
        planned = yr["housing_rec"] + yr["down"] + yr["living"]
        essential = yr["housing_rec"] + yr["down"] + essential_share * yr["living"]
        inc = yr["income"]
        draw = retirement_withdrawal_request(rule, liquid, opening_liquid, planned - inc)
        requested = max(essential, inc + draw)
        available = liquid + inc
        paid = min(available, requested)
        if paid < planned - TOL and first_budget_gap is None:
            first_budget_gap = yr["age"]
        coverage += min(paid / planned, 1.0) if planned > 0 else 1.0
        liquid = max(0.0, available - paid) * float(factor)
        if paid < essential - TOL:
            return False, False, coverage / n_years
    if liquid < reserve - TOL:
        return False, False, coverage / n_years
    return True, (first_budget_gap is None), coverage / n_years


def evaluate_paths(
    paths: np.ndarray,
    buy: bool,
    tau: int,
    essential_share: float = 0.70,
    deflators_by_path: np.ndarray | None = None,
):
    """Evaluate all three withdrawal rules across paired paths."""
    offset = tau - START_AGE
    base_sched = build_schedule(buy=buy, tau=tau) if deflators_by_path is None else None
    per_rule = {r: dict(reached=0, essential=0, full=0, covs=[]) for r in RULES}
    opening_bals = []
    for j in range(len(paths)):
        sched = (
            base_sched
            if deflators_by_path is None
            else build_schedule(buy=buy, tau=tau, deflators=deflators_by_path[j])
        )
        opening = run_working_phase(sched, paths[j], tau)
        if opening is None:
            continue
        opening_bals.append(opening)
        ret_sched = sched[offset:]
        ret_fac = paths[j, offset:]
        for r in RULES:
            ess_ok, full_ok, cov = replay_retirement(r, opening, ret_sched, ret_fac, essential_share)
            st = per_rule[r]
            st["reached"] += 1
            st["essential"] += int(ess_ok)
            st["full"] += int(full_ok)
            st["covs"].append(cov * 100.0)
    summary = {}
    for r in RULES:
        st = per_rule[r]
        summary[r] = dict(
            reached=st["reached"],
            essential=st["essential"],
            full=st["full"],
            coverage=mean(st["covs"]) if st["covs"] else None,
            covs=st["covs"],
        )
    summary["opening_bals"] = opening_bals
    return summary


def sampled_paths_and_deflators(block: int = 2, stock: float = 0.4, seed: int = 42, n_paths: int = 5000):
    """Generate paired US 2016-2025 moving-block real growth paths and cumulative inflation deflators."""
    rows = history("US")
    rows = rows[rows["year"] >= 2016]
    rng = np.random.Generator(np.random.PCG64(seed))
    starts = rng.integers(len(rows) - block + 1, size=(n_paths, (HORIZON + block - 1) // block))
    ix = (starts[:, :, None] + np.arange(block)).reshape(n_paths, -1)[:, :HORIZON]
    gross = (1.0 + stock * rows["stocks"] + (1.0 - stock) * rows["bonds"]) / (1.0 + rows["inflation"])
    paths = gross[ix]
    infl = rows["inflation"][ix]
    # Cumulative inflation from purchase year (age 35, index 5): deflator=1 at age 35
    buy_idx = US_HOUSEHOLD["buy_age"] - START_AGE
    deflators = np.ones_like(paths)
    for t in range(buy_idx + 1, HORIZON):
        deflators[:, t] = deflators[:, t - 1] * (1.0 + infl[:, t - 1])
    return paths, deflators


def historical_49_windows(stock: float = 0.4):
    """Build 49 overlapping 50-year U.S. historical windows (1928-1977 through 1976-2025)."""
    rows = history("US")
    gross = (1.0 + stock * rows["stocks"] + (1.0 - stock) * rows["bonds"]) / (1.0 + rows["inflation"])
    n_win = len(rows) - HORIZON + 1
    ix = np.arange(n_win)[:, None] + np.arange(HORIZON)
    paths = gross[ix]
    infl = rows["inflation"][ix]
    buy_idx = US_HOUSEHOLD["buy_age"] - START_AGE
    deflators = np.ones_like(paths)
    for t in range(buy_idx + 1, HORIZON):
        deflators[:, t] = deflators[:, t - 1] * (1.0 + infl[:, t - 1])
    return paths, deflators


def compute_mechanism_and_ci(paths: np.ndarray, essential_share: float = 0.70):
    """Compute U.S. age-40..65 sweep, age-55 2x2 Shapley decomposition, and conditional 95% CIs."""
    sweep = []
    for tau in range(40, 66):
        rent = evaluate_paths(paths, buy=False, tau=tau, essential_share=essential_share)
        buy = evaluate_paths(paths, buy=True, tau=tau, essential_share=essential_share)
        sweep.append(
            dict(
                tau=tau,
                rent={r: {k: rent[r][k] for k in ("reached", "essential", "full", "coverage")} for r in RULES},
                rent_delta_pp=rent["percentage"]["coverage"] - rent["fixed"]["coverage"],
                rent_median_bal=median(rent["opening_bals"]),
                buy={r: {k: buy[r][k] for k in ("reached", "essential", "full", "coverage")} for r in RULES},
                buy_delta_pp=buy["percentage"]["coverage"] - buy["fixed"]["coverage"],
                buy_median_bal=median(buy["opening_bals"]),
            )
        )

    # 2x2 crossing at tau=55
    tau = 55
    offset = tau - START_AGE
    sched_buy = build_schedule(buy=True, tau=tau)
    sched_rent = build_schedule(buy=False, tau=tau)
    bals = {
        "buy": [run_working_phase(sched_buy, paths[j], tau) for j in range(len(paths))],
        "rent": [run_working_phase(sched_rent, paths[j], tau) for j in range(len(paths))],
    }
    ret_scheds = {"buy": sched_buy[offset:], "rent": sched_rent[offset:]}

    decomp = {}
    paired_deltas = {}
    for bal_src in ("buy", "rent"):
        for hsg_src in ("buy", "rent"):
            covs = {r: [] for r in RULES}
            counts = {r: dict(essential=0, full=0) for r in RULES}
            for j in range(len(paths)):
                opening = bals[bal_src][j]
                ret_fac = paths[j, offset:]
                for r in RULES:
                    ess_ok, full_ok, cov = replay_retirement(
                        r, opening, ret_scheds[hsg_src], ret_fac, essential_share
                    )
                    counts[r]["essential"] += int(ess_ok)
                    counts[r]["full"] += int(full_ok)
                    covs[r].append(cov * 100.0)
            key = f"bal_{bal_src}__hsg_{hsg_src}"
            paired_deltas[key] = np.array(covs["percentage"]) - np.array(covs["fixed"])
            decomp[key] = {
                r: dict(
                    reached=len(paths),
                    essential=counts[r]["essential"],
                    full=counts[r]["full"],
                    coverage=mean(covs[r]),
                )
                for r in RULES
            }
            decomp[key]["delta_pp"] = float(np.mean(paired_deltas[key]))

    d_bb = decomp["bal_buy__hsg_buy"]["delta_pp"]
    d_br = decomp["bal_buy__hsg_rent"]["delta_pp"]
    d_rb = decomp["bal_rent__hsg_buy"]["delta_pp"]
    d_rr = decomp["bal_rent__hsg_rent"]["delta_pp"]
    phi_bal = 0.5 * ((d_bb - d_rb) + (d_br - d_rr))
    phi_hsg = 0.5 * ((d_bb - d_br) + (d_rb - d_rr))

    buy_arr = paired_deltas["bal_buy__hsg_buy"]
    rent_arr = paired_deltas["bal_rent__hsg_rent"]
    gap_arr = buy_arr - rent_arr
    ci = lambda a: 1.96 * float(np.std(a, ddof=1)) / math.sqrt(len(a))
    uncertainty = dict(
        buy_delta_pp=float(np.mean(buy_arr)),
        buy_ci95_half=ci(buy_arr),
        rent_delta_pp=float(np.mean(rent_arr)),
        rent_ci95_half=ci(rent_arr),
        gap_pp=float(np.mean(gap_arr)),
        gap_ci95_half=ci(gap_arr),
        pathwise_reversals=int(np.sum((buy_arr > 0) & (rent_arr < 0))),
        phi_bal_pp=phi_bal,
        phi_hsg_pp=phi_hsg,
        phi_bal_share=phi_bal / (phi_bal + phi_hsg),
        phi_hsg_share=phi_hsg / (phi_bal + phi_hsg),
    )
    return dict(sweep=sweep, decomp_55=decomp), uncertainty


def compute_historical_49w(h_paths: np.ndarray, h_deflators: np.ndarray):
    """Replay 49 overlapping 50-year U.S. historical windows under real and nominal mortgages."""
    out = {}
    for label, defl in (("real_mortgage", None), ("nominal_mortgage", h_deflators)):
        rev_ages = []
        tau_details = {}
        for tau in range(40, 66):
            buy = evaluate_paths(h_paths, buy=True, tau=tau, essential_share=0.70, deflators_by_path=defl)
            rent = evaluate_paths(h_paths, buy=False, tau=tau, essential_share=0.70, deflators_by_path=None)
            b_del = buy["percentage"]["coverage"] - buy["fixed"]["coverage"]
            r_del = rent["percentage"]["coverage"] - rent["fixed"]["coverage"]
            if b_del > 0 > r_del:
                rev_ages.append(tau)
            if tau in (54, 55):
                b_arr = np.array(buy["percentage"]["covs"]) - np.array(buy["fixed"]["covs"])
                r_arr = np.array(rent["percentage"]["covs"]) - np.array(rent["fixed"]["covs"])
                tau_details[f"tau{tau}"] = dict(
                    tau=tau,
                    buy_reached=buy["fixed"]["reached"],
                    rent_reached=rent["fixed"]["reached"],
                    buy_fixed_comp=buy["fixed"]["full"],
                    rent_fixed_comp=rent["fixed"]["full"],
                    buy_delta_pp=b_del,
                    rent_delta_pp=r_del,
                    indiv_rev_windows=int(np.sum((b_arr > 0) & (r_arr < 0))),
                )
        out[label] = dict(rev_ages=rev_ages, **tau_details)
    return out


def compute_essential_shares(mc_paths: np.ndarray, h_paths: np.ndarray):
    """Sweep essential share of living costs from 50% to 100%."""
    shares = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0]
    result = {"mc": [], "hist_49w": []}
    for key, paths in (("mc", mc_paths), ("hist_49w", h_paths)):
        for s in shares:
            rev = []
            b55 = r55 = 0.0
            for tau in range(40, 66):
                buy = evaluate_paths(paths, buy=True, tau=tau, essential_share=s)
                rent = evaluate_paths(paths, buy=False, tau=tau, essential_share=s)
                bd = buy["percentage"]["coverage"] - buy["fixed"]["coverage"]
                rd = rent["percentage"]["coverage"] - rent["fixed"]["coverage"]
                if bd > 0 > rd:
                    rev.append(tau)
                if tau == 55:
                    b55, r55 = bd, rd
            result[key].append(dict(share=s, buy_55=b55, rent_55=r55, rev_ages=rev))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Verify against archived JSON results.")
    args = parser.parse_args()

    mc_paths, mc_defl = sampled_paths_and_deflators(block=2, stock=0.4, seed=42, n_paths=5000)
    # Cross-check market_paths parity with lifewealth.market
    plan = Plan(age=30, stop=50, end=80, market="US", stock=0.4, paths=5000, seed=42, block=2)
    assert np.allclose(mc_paths, market_paths(plan, first_year=2016), atol=1e-12)

    mech, unc = compute_mechanism_and_ci(mc_paths)
    h_paths, h_defl = historical_49_windows(stock=0.4)
    hist = compute_historical_49w(h_paths, h_defl)
    shares = compute_essential_shares(mc_paths, h_paths)

    # Sensitivity: 60/40 equity-bond reversal window and MC nominal mortgage
    mc60, _ = sampled_paths_and_deflators(block=2, stock=0.6, seed=42, n_paths=5000)
    rev60 = []
    for tau in range(40, 66):
        b = evaluate_paths(mc60, buy=True, tau=tau)
        r = evaluate_paths(mc60, buy=False, tau=tau)
        if (b["percentage"]["coverage"] - b["fixed"]["coverage"]) > 0 > (r["percentage"]["coverage"] - r["fixed"]["coverage"]):
            rev60.append(tau)

    mc_nom_55 = evaluate_paths(mc_paths, buy=True, tau=55, deflators_by_path=mc_defl)
    mc_nom_rev = []
    for tau in range(40, 66):
        b = evaluate_paths(mc_paths, buy=True, tau=tau, deflators_by_path=mc_defl)
        r = evaluate_paths(mc_paths, buy=False, tau=tau)
        if (b["percentage"]["coverage"] - b["fixed"]["coverage"]) > 0 > (r["percentage"]["coverage"] - r["fixed"]["coverage"]):
            mc_nom_rev.append(tau)

    print(f"MC age-55 Buy delta: {unc['buy_delta_pp']:+.2f} +/- {unc['buy_ci95_half']:.2f} pp")
    print(f"MC age-55 Rent delta: {unc['rent_delta_pp']:+.2f} +/- {unc['rent_ci95_half']:.2f} pp")
    print(f"MC age-55 Gap: {unc['gap_pp']:+.2f} +/- {unc['gap_ci95_half']:.2f} pp | Pathwise reversals: {unc['pathwise_reversals']}/5000")
    print(f"Shapley: phi_bal={unc['phi_bal_pp']:.2f} pp ({unc['phi_bal_share']*100:.1f}%), phi_hsg={unc['phi_hsg_pp']:.2f} pp ({unc['phi_hsg_share']*100:.1f}%)")
    print(f"MC 60/40 reversal ages: {rev60}")
    print(f"MC nominal mortgage age-55 completion: {mc_nom_55['fixed']['full']/50:.2f}%, delta={mc_nom_55['percentage']['coverage']-mc_nom_55['fixed']['coverage']:+.2f} pp, rev_ages={mc_nom_rev}")
    print(f"49-window real mortgage: rev={hist['real_mortgage']['rev_ages']}, tau55 buy={hist['real_mortgage']['tau55']['buy_delta_pp']:+.2f}, rent={hist['real_mortgage']['tau55']['rent_delta_pp']:+.2f}, indiv={hist['real_mortgage']['tau55']['indiv_rev_windows']}/49")
    print(f"49-window nominal mortgage: rev={hist['nominal_mortgage']['rev_ages']}, tau55 buy_fixed_comp={hist['nominal_mortgage']['tau55']['buy_fixed_comp']}/49")

    if args.verify:
        res_dir = ROOT / "experiments" / "results"
        arch_mech = json.loads((res_dir / "mechanism_results_us.json").read_text(encoding="utf-8"))
        for row_new, row_old in zip(mech["sweep"], arch_mech["sweep"], strict=True):
            assert row_new["tau"] == row_old["tau"]
            assert abs(row_new["buy_delta_pp"] - row_old["buy_delta_pp"]) < 1e-9
            assert abs(row_new["rent_delta_pp"] - row_old["rent_delta_pp"]) < 1e-9
        for cell_k in ("bal_buy__hsg_buy", "bal_buy__hsg_rent", "bal_rent__hsg_buy", "bal_rent__hsg_rent"):
            assert abs(mech["decomp_55"][cell_k]["delta_pp"] - arch_mech["decomp_55"][cell_k]["delta_pp"]) < 1e-9

        arch_hist = json.loads((res_dir / "historical_lifecycle_us.json").read_text(encoding="utf-8"))["historical_49w"]
        for mode in ("real_mortgage", "nominal_mortgage"):
            assert hist[mode]["rev_ages"] == arch_hist[mode]["rev_ages"]
            assert hist[mode]["tau55"]["buy_fixed_comp"] == arch_hist[mode]["tau55"]["buy_fixed_comp"]
            assert abs(hist[mode]["tau55"]["buy_delta_pp"] - arch_hist[mode]["tau55"]["buy_delta_pp"]) < 1e-9

        arch_sh = json.loads((res_dir / "essential_share_results.json").read_text(encoding="utf-8"))
        for series in ("mc", "hist_49w"):
            for r_new, r_old in zip(shares[series], arch_sh[series], strict=True):
                assert r_new["share"] == r_old["share"]
                assert abs(r_new["buy_55"] - r_old["buy_55"]) < 1e-9
                assert abs(r_new["rent_55"] - r_old["rent_55"]) < 1e-9
                assert r_new["rev_ages"] == r_old["rev_ages"]
        print("ALL EXTENDED ANALYSES MATCH ARCHIVED JSONS WITHIN 1e-9.")


if __name__ == "__main__":
    main()
