"""Compare the same benchmark household across matched Chinese and U.S. market paths."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

from run_lifecycle import HERE, results as lifecycle_results


def run_market(market, household):
    command = [sys.executable, str(HERE / "run_family_scenarios.py"), "--market", market, "--household", household]
    fixed = json.loads(subprocess.check_output(command, text=True))
    lifecycle = lifecycle_results(market, household)
    assert fixed["market"] == lifecycle["market"]
    assert fixed["household"] == lifecycle["household"]

    by_block = {item["block"]: item["scenarios"] for item in fixed["experiments"]}
    for experiment in lifecycle["experiments"]:
        for planned, retired in zip(by_block[experiment["block"]], experiment["scenarios"], strict=True):
            assert planned["id"] == retired["id"]
            for source, target in zip(planned["routes"], retired["routes"], strict=True):
                assert (source["housing"], source["retirement_age"]) == (target["housing"], target["retirement_age"])
                fixed_policy = next(item for item in target["policies"] if item["rule"] == "fixed")
                assert source["passing"] == fixed_policy["full_budget_completed"]
                assert source["pre_retirement_gaps"] == target["pre_retirement_gaps"]
    return {"fixed_plans": fixed, "retirement_policies": lifecycle}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--household", choices=("CN", "US"), default="CN")
    parser.add_argument("--output", type=Path, help="Write the paired full results as JSON.")
    args = parser.parse_args()
    markets = {market: run_market(market, args.household) for market in ("CN", "US")}
    cn, us = (markets[market]["fixed_plans"] for market in ("CN", "US"))
    compare = ("historical_years", "stock_weight", "seed", "paths", "main_block_size")
    assert all(cn["market"][key] == us["market"][key] for key in compare)
    assert cn["household"] == us["household"]

    report = {
        "protocol": {
            **{key: cn["market"][key] for key in compare},
            "household": "Same stylized household in both market regimes; amounts are benchmark monetary units.",
            "annual_ordinary_living_cost_unit": cn["household"]["livingCosts"],
            "amounts_comparable_as": "Multiples of annual ordinary living costs, rather than local-currency amounts.",
        },
        "markets": markets,
    }
    payload = json.dumps(report, indent=2) + "\n"
    if args.output:
        args.output.write_text(payload, encoding="utf-8")
    else:
        sys.stdout.write(payload)


if __name__ == "__main__":
    main()
