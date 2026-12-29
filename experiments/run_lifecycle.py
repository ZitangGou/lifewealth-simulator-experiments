"""Compare retirement policies after replaying the same family's working years."""

import argparse
import json
import subprocess
import sys
from math import isclose
from pathlib import Path
from statistics import mean, median
from typing import NamedTuple

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from lifewealth.retirement_core import retirement_withdrawal_request


TOLERANCE = 0.005
PRIMARY_ESSENTIAL_SHARE = 0.70
RULES = ("fixed", "percentage", "adaptive")


class RetirementYear(NamedTuple):
    age: int
    income: float
    planned: float
    essential: float
    one_off: float


class Outcome(NamedTuple):
    first_budget_gap: int | None
    first_essential_gap: int | None
    touched_zero: bool
    coverage: float
    terminal_liquid: float | None


def retirement_years(schedule, essential_share):
    for year in schedule:
        housing = year["housingCosts"] + year["downPayment"] + year["mortgage"]
        income = year["income"] - year["incomeLoss"] + year["pension"] + year["extraIncome"]
        yield RetirementYear(
            age=year["age"], income=income, planned=housing + year["livingCosts"],
            essential=housing + essential_share * year["livingCosts"],
            one_off=year["extraExpense"],
        )


def replay(rule, opening_liquid, years, factors, reserve):
    liquid = opening_liquid
    first_budget_gap = None
    touched_zero = liquid <= 0
    coverage = 0.0
    for year, factor in zip(years, factors, strict=True):
        # Pension and other income are available first. The legacy percentage
        # rules request a draw on the portfolio, with the retirement opening
        # balance as the reference for the 3.5%/4.5% switch.
        draw = retirement_withdrawal_request(
            rule, liquid, opening_liquid, year.planned - year.income
        )
        requested = max(year.essential, year.income + draw) + year.one_off
        available = liquid + year.income
        paid = min(available, requested)
        target = year.planned + year.one_off
        if paid < target - TOLERANCE and first_budget_gap is None:
            first_budget_gap = year.age
        coverage += min(paid / target, 1.0) if target > 0 else 1.0
        liquid = max(0.0, available - paid) * factor
        touched_zero |= liquid <= 0
        if paid < year.essential + year.one_off - TOLERANCE:
            # A missed essential payment ends the funded plan. Subsequent
            # years contribute zero coverage, so early exits do not inflate it.
            return Outcome(first_budget_gap, year.age, touched_zero, coverage / len(years), None)

    if liquid < reserve - TOLERANCE:
        return Outcome(first_budget_gap, None, touched_zero, coverage / len(years), None)
    return Outcome(first_budget_gap, None, touched_zero, coverage / len(years), liquid)


def evaluate_route(route, paths, essential_share, reserve):
    years = list(retirement_years(route["retirement_years"], essential_share))
    reached = [
        (state, factors[route["offset"]:])
        for state, factors in zip(route["outcomes"], paths, strict=True)
        if "opening_liquid" in state
    ]
    initial_balances = [state["opening_liquid"] for state, _ in reached]
    policies = []
    for rule in RULES:
        outcomes = []
        for state, factors in reached:
            outcome = replay(rule, state["opening_liquid"], years, factors, reserve)
            if rule == "fixed":
                assert outcome.first_budget_gap == state["fixed_first_gap_age"]
                if state["fixed_terminal_balance"] is not None:
                    assert outcome.terminal_liquid is not None
                    assert isclose(
                        outcome.terminal_liquid, state["fixed_terminal_balance"],
                        rel_tol=0, abs_tol=TOLERANCE,
                    )
            outcomes.append(outcome)
        terminals = [item.terminal_liquid for item in outcomes if item.terminal_liquid is not None]
        policies.append({
            "rule": rule,
            "essential_completed": len(terminals),
            "full_budget_completed": sum(
                item.first_budget_gap is None and item.terminal_liquid is not None for item in outcomes
            ),
            "touched_zero_in_retirement": sum(item.touched_zero for item in outcomes),
            "mean_retirement_budget_coverage": mean(item.coverage for item in outcomes) if outcomes else None,
            "median_terminal_liquid_among_essential_completions": median(terminals) if terminals else None,
        })
    return {
        "housing": route["housing"], "retirement_age": route["retirement_age"],
        "pre_retirement_gaps": len(paths) - len(reached), "reached_retirement": len(reached),
        "median_retirement_opening_liquid": median(initial_balances) if reached else None,
        "retirement_opening_debt": route["debt"], "retirement_opening_home_value": route["homeValue"],
        "first_pension_age": next(
            (year["age"] for year in route["retirement_years"] if year["pension"] > 0), None
        ),
        "policies": policies,
    }


def evaluate_block(batch, shares, reserve):
    return [
        {
            "block": batch["block"], "essential_living_share": share,
            "scenarios": [
                {
                    "id": scenario["id"],
                    "routes": [evaluate_route(route, batch["paths"], share, reserve) for route in scenario["routes"]],
                }
                for scenario in batch["scenarios"]
            ],
        }
        for share in shares
    ]


def results(market="CN", household="CN"):
    command = [
        sys.executable, str(HERE / "run_family_scenarios.py"),
        "--retirement-handoff", "--market", market, "--household", household,
    ]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as source:
        metadata = json.loads(next(source.stdout))
        report = {**metadata, "primary_essential_living_share": PRIMARY_ESSENTIAL_SHARE, "experiments": []}
        for line in source.stdout:
            batch = json.loads(line)
            shares = (PRIMARY_ESSENTIAL_SHARE,)
            if batch["block"] == metadata["market"]["main_block_size"]:
                shares += (0.50, 1.00)
            report["experiments"].extend(evaluate_block(batch, shares, metadata["household"]["reserve"]))
        if source.wait():
            raise subprocess.CalledProcessError(source.returncode, command)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--market", choices=("CN", "US"), default="CN")
    parser.add_argument("--household", choices=("CN", "US"), default="CN")
    parser.add_argument("--output", type=Path, help="Write the full report to a JSON file.")
    args = parser.parse_args()
    payload = json.dumps(results(args.market, args.household), indent=2) + "\n"
    if args.output:
        args.output.write_text(payload, encoding="utf-8")
    else:
        sys.stdout.write(payload)


if __name__ == "__main__":
    main()
