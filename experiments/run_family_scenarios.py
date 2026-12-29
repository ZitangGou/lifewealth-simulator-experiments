"""Run the sandbox household on matched 2016–2025 market histories."""

import argparse
import json
import subprocess
import sys
from dataclasses import replace
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from lifewealth.market import market_paths
from lifewealth.plan import Plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--market", choices=("CN", "US"), default="CN")
    parser.add_argument("--household", choices=("CN", "US"), default="CN")
    parser.add_argument("--retirement-handoff", action="store_true")
    args = parser.parse_args()
    first_year, last_year = 2016, 2025
    plan = Plan(age=30, stop=50, end=80, market=args.market, stock=0.4, paths=5000, seed=42)
    experiment = {
        "household_profile": args.household,
        "market": {
            "snapshot": plan.data_version,
            "historical_years": [first_year, last_year],
            "stock_weight": plan.stock,
            "seed": plan.seed,
            "paths": plan.paths,
            "main_block_size": 2,
        },
        "paths_by_block": {
            block: market_paths(replace(plan, block=block), first_year=first_year).tolist()
            for block in (2, 1, 5)
        },
    }
    command = ["node", str(HERE / "family_scenarios.mjs")]
    if args.retirement_handoff:
        command.append("--retirement-handoff")
    subprocess.run(command, input=json.dumps(experiment), text=True, check=True)


if __name__ == "__main__":
    main()
