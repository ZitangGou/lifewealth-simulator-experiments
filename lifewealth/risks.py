import json
from functools import lru_cache
from pathlib import Path

import numpy as np

PRESET = "US2024-v1"
AUTO_JOB = ("US2024", "失业")
AUTO_HOSPITAL = ("US2024", "住院")


@lru_cache
def calibration():
    path = Path(__file__).resolve().parents[1] / "data/us_life_risks_2024.json"
    values = json.loads(path.read_text())
    if values["id"] != PRESET:
        raise ValueError("人生风险数据版本不匹配")
    return values


def apply_us_risks(plan, wage, due, active):
    """Independent annual draws for a single earner and a single person's hospital costs."""
    cal = calibration()
    ages = np.arange(plan.age, plan.end)
    manual = {event.kind for event in plan.events}
    if "job" not in manual:
        rng = np.random.default_rng([plan.seed, 2024, 1])
        prob = cal["worked_and_unemployed_thousands"] / cal["worked_thousands"]
        flags = (rng.random(wage.shape) < prob) & (ages >= 16)
        bounds = np.array(cal["weeks_groups"])
        group = rng.choice(
            len(bounds), flags.sum(), p=bounds[:, 2] / bounds[:, 2].sum()
        )
        weeks = rng.integers(bounds[group, 0], bounds[group, 1] + 1)
        wage[flags] *= 1 - weeks / 52
        active[AUTO_JOB] = flags
    if "ill" not in manual:
        rng = np.random.default_rng([plan.seed, 2024, 2])
        draws = rng.random(due.shape)
        cost_draws = rng.random(due.shape)
        flags = np.zeros(due.shape, bool)
        bands = cal["hospital"]
        for idx, band in enumerate(bands):
            upper = bands[idx + 1]["min_age"] if idx + 1 < len(bands) else np.inf
            cols = (ages >= band["min_age"]) & (ages < upper)
            hits = (draws < band["probability"]) & cols
            cdf = np.cumsum(band["conditional_weights"])
            cdf[-1] = 1.0
            due[hits] += np.asarray(band["oop_usd"])[
                np.searchsorted(cdf, cost_draws[hits], side="right")
            ]
            flags |= hits
        active[AUTO_HOSPITAL] = flags
