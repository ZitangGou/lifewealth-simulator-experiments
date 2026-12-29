import json
from functools import lru_cache
from pathlib import Path

import numpy as np

PRESET = "CN-Hunan2025-v1"
AUTO_JOB = ("CN-Hunan2025", "失业")
AUTO_HOSPITAL = ("CN-Hunan2025", "住院")


@lru_cache
def calibration():
    path = Path(__file__).resolve().parents[1] / "data/cn_hunan_2025.json"
    values = json.loads(path.read_text())
    if values["id"] != PRESET:
        raise ValueError("湖南数据版本不匹配")
    return values


def job_transitions(months):
    stock = calibration()["urban_unemployment_stock"]
    find_job = 1 / months
    lose_job = stock / (1 - stock) * find_job
    return lose_job, find_job


def hospital_rates(group):
    row = calibration()["hospital"][group]
    frequency = row["admissions_10k"] / row["enrolled_10k"]
    # Both currency fields are in 100m yuan, admissions in 10k stays.
    bill = 10000 * (row["billed_100m"] - row["fund_paid_100m"]) / row["admissions_10k"]
    return frequency, bill


def apply_risks(plan, wage, due, active):
    manual = {event.kind for event in plan.events}
    if "job" not in manual:
        lose_job, find_job = job_transitions(plan.cn_spell_months)
        flags = np.zeros(wage.shape, dtype=bool)
        for worker, share in enumerate(
            (1 - plan.cn_second_share, plan.cn_second_share)
        ):
            if share == 0:
                continue
            rng = np.random.default_rng([plan.seed, 2025, 10 + worker])
            unemployed = np.zeros(len(wage), dtype=bool)
            for j in range(wage.shape[1]):
                months_lost = np.zeros(len(wage), dtype=int)
                for _ in range(12):
                    draw = rng.random(len(wage))
                    unemployed = np.where(unemployed, draw >= find_job, draw < lose_job)
                    months_lost += unemployed
                wage[:, j] -= share * months_lost / 12
                flags[:, j] |= months_lost > 0
        np.clip(wage, 0, 1, out=wage)
        active[AUTO_JOB] = flags
    if "ill" not in manual:
        flags = np.zeros(due.shape, dtype=bool)
        for group, people, stream in (
            ("employee", plan.cn_employee_members, 21),
            ("resident", plan.cn_resident_members, 22),
        ):
            if people:
                rate, bill = hospital_rates(group)
                rng = np.random.default_rng([plan.seed, 2025, stream])
                admissions = rng.poisson(people * rate, due.shape)
                due += admissions * bill
                flags |= admissions > 0
        active[AUTO_HOSPITAL] = flags
