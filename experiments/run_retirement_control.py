#!/usr/bin/env python3
"""Reproduce the 30-year 69-window U.S. retirement-only sequence-of-returns control (Table 5)."""

from __future__ import annotations

import argparse
import json
import random
import sys
from dataclasses import replace
from math import ceil, prod
from pathlib import Path
from statistics import mean
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from lifewealth.market import history
from lifewealth import retirement_core as core

HORIZON = 30
TRIALS = 5_000
SEED = 42


def historical_factors_60_40():
    rows = history("US")
    return [
        float((1.0 + 0.6 * r["stocks"] + 0.4 * r["bonds"]) / (1.0 + r["inflation"]))
        for r in rows
    ]


def sample_paths(factors, block_size: int):
    rng = random.Random(SEED)
    for _ in range(TRIALS):
        path = []
        for _ in range(HORIZON // block_size):
            start = rng.randrange(len(factors) - block_size + 1)
            path.extend(factors[start : start + block_size])
        yield path


def required_capital(path, shock_year: int | None) -> float:
    need = 0.0
    for year in range(HORIZON, 0, -1):
        draw = 40_000.0 + 100_000.0 * (year == shock_year)
        need = draw + need / path[year - 1]
    return need


def summarize(paths):
    paths = list(paths)
    rank = ceil(0.9 * len(paths)) - 1
    return [sorted(required_capital(p, shock) for p in paths)[rank] for shock in (None, 3, 20)]


def replay_rule(plan, factors):
    returns = iter(f - 1.0 for f in factors)
    with patch.object(core, "_portfolio_return", lambda rng, portfolio, crisis: next(returns)):
        outcome = core.simulate_path(plan)
    opening = plan.initial_wealth
    covered, payments = [], []
    for row in outcome["rows"]:
        paid = min(opening, -row["cashflow"])
        payments.append(paid)
        covered.append(min(paid, plan.annual_expenses))
        opening = row["wealth"]
    met_budget = all(amount >= plan.annual_expenses - 0.005 for amount in covered)
    if plan.withdrawal_strategy == "fixed":
        assert met_budget == (plan.initial_wealth >= required_capital(factors, None) - 0.005)
    return outcome["ruined_retired"], met_budget, mean(covered) / plan.annual_expenses


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Verify against experiments/results/us_paper_results.json.")
    args = parser.parse_args()

    factors = historical_factors_60_40()
    windows = [factors[i : i + HORIZON] for i in range(len(factors) - HORIZON + 1)]
    capital = {
        "constant": summarize([[prod(w) ** (1.0 / HORIZON)] * HORIZON for w in windows]),
        "chronological": summarize(windows),
        "reversed": summarize([w[::-1] for w in windows]),
        "block_5": summarize(sample_paths(factors, 5)),
        "block_1": summarize(sample_paths(factors, 1)),
    }
    plan = core.SimulationConfig(
        current_age=60,
        retirement_age=60,
        life_expectancy=60 + HORIZON - 1,
        initial_wealth=1_000_000,
        annual_income=0,
        annual_expenses=40_000,
        inflation=0,
        retirement_expense_ratio=1,
        events=core.EventConfig(
            unemployment_probability=0,
            medical_probability=0,
            windfall_probability=0,
            crisis_probability=0,
        ),
    )
    withdrawals = []
    for rule in ("fixed", "percentage", "adaptive"):
        cfg = replace(plan, withdrawal_strategy=rule)
        outcomes = [replay_rule(cfg, w) for w in windows]
        zeros, met, cov = zip(*outcomes)
        withdrawals.append(
            dict(rule=rule, touched_zero=sum(zeros), met_budget_every_year=sum(met), mean_capped_coverage=mean(cov))
        )

    print(f"30-year retirement-only control ({len(windows)} overlapping U.S. windows, 1928-2025):")
    for k, vals in capital.items():
        print(f"  {k:15s}: Base={vals[0]:9.1f}  Year3={vals[1]:9.1f}  Year20={vals[2]:9.1f}")
    for w in withdrawals:
        print(f"  rule={w['rule']:10s} touched_zero={w['touched_zero']:2d} met_budget={w['met_budget_every_year']:2d}/69")

    if args.verify:
        arch = json.loads((ROOT / "experiments" / "results" / "us_paper_results.json").read_text(encoding="utf-8"))
        assert len(windows) == arch["windows"]
        for k, vals in capital.items():
            for a, b in zip(vals, arch["capital"][k], strict=True):
                assert abs(a - b) < 1e-6, f"Mismatch on {k}: {a} vs {b}"
        for w_new, w_old in zip(withdrawals, arch["withdrawals"], strict=True):
            assert w_new["rule"] == w_old["rule"]
            assert w_new["touched_zero"] == w_old["touched_zero"]
            assert w_new["met_budget_every_year"] == w_old["met_budget_every_year"]
        print("TABLE 5 RETIREMENT CONTROL VERIFIED AGAINST ARCHIVED JSON.")


if __name__ == "__main__":
    main()
