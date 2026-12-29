#!/usr/bin/env python3
"""Extract the three financial figures from archived experiments (Python 3, stdlib).

Run from the project root, or pass --root /path/to/FinTech. Output defaults to
chart_data.json beside this script. All measurements come from the raw JSONs.
Optional --check-v9 compares them with the original TikZ drawing instructions.
"""
import argparse
import json
from pathlib import Path

PROFILES = {
    "CN": "experiments/results/cn_household_cross_market.json",
    "US": "experiments/results/us_household_cross_market.json",
}
MECHANISM = "experiments/results/mechanism_results_us.json"
SHARES = "experiments/results/essential_share_results.json"
RULES = {"fixed": "Fixed", "percentage": "4% of balance", "adaptive": "Switch"}
HOUSING = ("rent", "buy")
AGES = list(range(40, 66))
TAU = 55
BASELINE = 0.7
PATHS = 5000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def select(rows, **filters):
    matches = [r for r in rows if all(r[k] == v for k, v in filters.items())]
    require(len(matches) == 1, f"Expected one row for {filters}, got {len(matches)}")
    return matches[0]


def scenario(group, **filters):
    exp = select(group["experiments"], block=2, **filters)
    return select(exp["scenarios"], id="income_loss")


def extract(root):
    def read(path):
        return json.loads((root / path).read_text(encoding="utf-8"))

    life = {"target_pct": 90, "markers": []}
    bars = {}
    for profile, source in PROFILES.items():
        market = read(source)["markets"][profile]
        fixed, policies = market["fixed_plans"], market["retirement_policies"]
        for group in (fixed, policies):
            m, h = group["market"], group["household"]
            require((m["historical_years"], m["seed"], m["stock_weight"], m["paths"]) ==
                    ([2016, 2025], 42, 0.4, PATHS), f"Unexpected {profile} market")
            require((h["home"]["age"], h["shock"]["age"], h["endAge"]) == (35, 38, 79)
                    and h["shock"]["loss"] * 2 == h["salary"], "Unexpected household")
        require(fixed["target"] * 100 == life["target_pct"], "Unexpected target")
        selected = scenario(fixed)
        by_age = selected["by_age"]
        require([p["age"] for p in by_age] == AGES, f"Missing ages for {profile}")
        life[profile] = {k: [p[k] * 100 / PATHS for p in by_age] for k in HOUSING}
        route = select(scenario(policies, essential_living_share=BASELINE)["routes"],
                       housing="buy", retirement_age=TAU)
        policies = [select(route["policies"], rule=r) for r in RULES]
        bars[profile] = {
            "reached": route["reached_retirement"],
            "essential": [p["essential_completed"] for p in policies],
            "full": [p["full_budget_completed"] for p in policies],
        }
        require(bars[profile]["full"][0] == select(by_age, age=TAU)["buy"],
                f"{profile} fixed-budget count disagrees with age sweep")
        require(all(0 <= f <= e <= bars[profile]["reached"] <= PATHS
                    for e, f in zip(bars[profile]["essential"], bars[profile]["full"])),
                f"Invalid {profile} completion counts")

    for profile, housing, age in (("CN", "rent", 47), ("CN", "buy", TAU),
                                  ("US", "buy", TAU), ("US", "buy", 61)):
        life["markers"].append({"profile": profile, "housing": housing, "age": age,
                                "pct": life[profile][housing][AGES.index(age)]})

    mechanism = read(MECHANISM)
    rows = mechanism["sweep"]
    require([p["tau"] for p in rows] == AGES, "Incomplete U.S. age sweep")
    sweep = {k: [p[k + "_delta_pp"] for p in rows] for k in HOUSING}
    for k in HOUSING:
        require([p[k]["fixed"]["full"] * 100 / PATHS for p in rows] == life["US"][k],
                f"Fixed-budget results disagree for U.S. {k}")
        for p in rows:
            diff = p[k]["percentage"]["coverage"] - p[k]["fixed"]["coverage"]
            require(abs(diff - p[k + "_delta_pp"]) < 1e-10, "Coverage gain mismatch")
    us_buy = select(rows, tau=TAU)["buy"]
    for field in ("essential", "full"):
        require([us_buy[r][field] for r in RULES] == bars["US"][field],
                f"U.S. age-55 {field} results disagree")
    matrix = []
    for balance in ("buy", "rent"):
        for housing in ("buy", "rent"):
            cell = mechanism["decomp_55"][f"bal_{balance}__hsg_{housing}"]
            diff = cell["percentage"]["coverage"] - cell["fixed"]["coverage"]
            require(abs(diff - cell["delta_pp"]) < 1e-10, "Invalid decomposition")
            matrix.append(dict(balance=balance, housing=housing, delta_pp=cell["delta_pp"]))
    withdrawals = {
        "rules": list(RULES.values()),
        "bars": bars,
        "sweep": sweep,
        "reversal_ages": [age for age, b, r in zip(AGES, sweep["buy"], sweep["rent"])
                          if b > 0 > r],
        "markers": {"age": TAU, **{k: sweep[k][AGES.index(TAU)] for k in HOUSING}},
        "mechanism": matrix,
    }

    raw = read(SHARES)
    shares = {"shares_pct": list(range(50, 101, 10)), "baseline_pct": int(BASELINE * 100),
              "marker_shares_pct": [50, 70, 100], "age": TAU}
    for study in ("mc", "hist_49w"):
        data = raw[study]
        require([row["share"] * 100 for row in data] == shares["shares_pct"],
                f"Missing shares in {study}")
        shares[study] = {k: [row[k + "_55"] for row in data] for k in HOUSING}
    base = select(raw["mc"], share=BASELINE)
    require(base["rev_ages"] == withdrawals["reversal_ages"], "Reversal ages disagree")
    for k in HOUSING:
        direct = select(matrix, balance=k, housing=k)["delta_pp"]
        for other in (base[k + "_55"], withdrawals["markers"][k]):
            require(abs(direct - other) < 1e-10, f"U.S. age-55 {k} gains disagree")

    return {
        "ages": AGES, "paths": PATHS, "lifecycle": life,
        "withdrawals": withdrawals, "essential_share": shares,
        "metadata": {
            "profiles": {"CN": "Chinese profile", "US": "U.S. profile"},
            "housing": {"rent": "Rent throughout", "buy": "Buy at age 35"},
            "lifecycle": "Original budget funded through age 79 (% of all paths), by retirement age.",
            "bars": "U.S. and Chinese buyers retiring at 55. Counts in withdrawals.rules order.",
            "essential": "Essential payments", "full": "Original budget",
            "sweep": "U.S. coverage gain by retirement age, 70% essential living-cost share.",
            "mechanism": "U.S. age 55. Balance source crossed with recurring housing payment schedule.",
            "essential_share": "U.S. age 55, essential living-cost share in percent.",
            "marker_shares_pct": "Label these shares directly. Plot a dot at every share.",
            "coverage_gain": "Mean budget coverage under 4% of balance minus Fixed, in percentage points.",
            "mc": "2016–2025, 5000 paths, 40% stocks, two-year blocks, seed 42",
            "hist_49w": "1928–2025, 49 overlapping 50-year U.S. windows",
        },
        "sources": {
            "profiles": PROFILES, "filter": "markets[profile], block=2, scenario id=income_loss",
            "lifecycle": "fixed_plans.experiments[].scenarios[].by_age[] (100 * count / paths)",
            "bars": "retirement_policies, essential_living_share=0.7, routes[buy, 55].policies",
            "rules": RULES,
            "sweep_and_mechanism": {"file": MECHANISM, "fields": ["sweep", "decomp_55"]},
            "essential_share": {"file": SHARES, "fields": ["share", "buy_55", "rent_55"]},
        },
    }


def check_v9(data, figures):
    """Audit the prior drawing without reading any measurements back into the output."""
    import re

    def tex(stem):
        return (figures / (stem + ".tex")).read_text(encoding="utf-8")

    def curves(text, groups, scale_x, bounds, tolerance, title):
        plots = re.findall(r"\\draw\[(rent|buy)curve\] plot coordinates \{([^}]+)\}", text)
        require(len(plots) == 2 * len(groups), "Missing curves")
        errors = []
        for i, group in enumerate(groups):
            low, high, height = bounds[i]
            pair = dict(plots[2*i:2*i+2])
            for k in HOUSING:
                xy = re.findall(r"\(([\d.]+),([\d.]+)\)", pair[k])
                require(len(xy) == len(group[k]), "Missing points")
                for j, ((x, y), value) in enumerate(zip(xy, group[k])):
                    require(abs(float(x) - scale_x*j) < 1e-8, "X coordinate mismatch")
                    errors.append(abs(high - float(y)*(high - low)/height - value))
        require(max(errors) < tolerance, f"{title} curve discrepancy {max(errors)} pp")
        print(f"{title}: {len(errors)} points, maximum absolute difference {max(errors):.6f} pp")

    life, wd, es = (data[key] for key in ("lifecycle", "withdrawals", "essential_share"))
    lt, wt, et = map(tex, ("lifecycle", "withdrawals", "essential-share"))
    curves(lt, [life[p] for p in PROFILES], 6.2, [(0, 100, 86)]*2, .006, "Completion")
    curves(wt, [wd["sweep"]], 7, [(-6, 8, 62)], .006, "Coverage by age")
    curves(et, [es["mc"], es["hist_49w"]], 30, [(-4, 8.5, 64), (-12, 9, 64)], .0065,
           "Coverage by essential share")

    coords = re.findall(r"plot coordinates \{([^}]+)\}", et)
    dots = re.findall(r"\\foreach \\x/\\y in \{([^}]+)\}", et)
    require(len(coords) == len(dots) == 4, "Missing essential-share markers")
    for line, markers in zip(coords, dots):
        require(re.findall(r"\(([\d.]+),([\d.]+)\)", line)
                == re.findall(r"([\d.]+)/([\d.]+)", markers), "Share markers off curve")

    def points(text):
        return re.findall(r"\\fill\[(teal|rust)\] +\(([\d.]+),([\d.]+)\) circle", text)

    for text, markers, step, top, scale in (
        (lt, life["markers"], 6.2, 100, .86),
        (wt, [dict(housing=k, age=TAU, pct=wd["markers"][k]) for k in ("buy", "rent")],
         7, 8, 62/14),
    ):
        require(len(points(text)) == len(markers), "Unexpected marker count")
        for (color, x, y), m in zip(points(text), markers):
            require((color == "teal") == (m["housing"] == "rent")
                    and abs(float(x) - (m["age"] - 40)*step) < 1e-8
                    and abs(top - float(y)/scale - m["pct"]) < .006, "Marker mismatch")
    require([f"{m['pct']:.1f}" for m in life["markers"]] ==
            re.findall(r"\\node\[annot, text=(?:teal|rust).*?([\d.]+)\\%", lt),
            "Unexpected lifecycle labels")
    age_list = wd["reversal_ages"]
    require(f"Reversal: {min(age_list)}--{max(age_list)}" in wt, "Reversal band mismatch")

    def labels(text):
        return re.findall(r"\\node\[val,.*?\{([^}]+)\};", text)

    counts = []
    for p in PROFILES:
        b = wd["bars"][p]
        require(f"{b['reached']:,} reach age 55" in wt, "Reached count mismatch")
        for e, f in zip(b["essential"], b["full"]):
            counts.extend((e, f))
    deltas = [v["delta_pp"] for v in wd["mechanism"]]
    require(labels(wt) == [f"{v:,}" for v in counts] + [f"${d:+.2f}$" for d in deltas],
            "Bar labels disagree")
    require(labels(et) == [f"${es[g][k][j]:+.2f}$" for g in ("mc", "hist_49w")
                           for k in ("buy", "rent") for j in (0, 2)] and
            all(abs(es[g][k][-1]) < .005 for g in ("mc", "hist_49w") for k in HOUSING),
            "Essential-share labels disagree")
    print("All bar labels, annotated rates and highlighted gains agree after rounding.")

    vertical = re.findall(r"\\vbar\{\d+\}\{\d+\}\{([\d.]+)\}|"
                          r"\\fill\[rust\] \(\d+,([\d.]+)\) rectangle \(\d+,56\)", wt)
    horizontal = re.findall(r"\\fill\[(?:navy|rust)[^]]*\] \(([\d.]+),[\d.]+\) "
                            r"rectangle \(([\d.]+),[\d.]+\);", wt.split("2x2 MECHANISM")[-1])
    require(len(vertical) == len(counts) and len(horizontal) == len(deltas), "Bar count mismatch")
    for (a, b), count in zip(vertical, counts):
        height = 56 - float(a or b)
        if abs(height - 56 * count/PATHS) > .01:
            print(f"v9 short bar for {count} path(s): {height:.2f} bp vs {56*count/PATHS:.4f} bp")
    for (a, b), delta in zip(horizontal, deltas):
        length = float(b) - float(a)
        if abs(length - abs(delta)*104/11.5) > .06:
            print(f"v9 short bar for {delta:+.2f} pp: {length:.2f} bp vs "
                  f"{abs(delta)*104/11.5:.4f} bp")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("chart_data.json"))
    parser.add_argument("--check-v9", action="store_true")
    args = parser.parse_args()
    data = extract(args.root)
    if args.check_v9:
        check_v9(data, args.root / "FinTech_LifeWealth_v9" / "figures")
    args.output.write_text(json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False)
                           + "\n", encoding="utf-8")
    print(f"Wrote {args.output}")


if __name__ == "__main__":
    main()
