"""Core simulation engine.

The reference implementation intentionally uses only Python's standard library so
the project can run offline.  An optional PyTorch implementation in
``gpu_policy_train.py`` accelerates the same state transitions on CUDA or Apple
Metal (MPS).

Two ledgers
-----------
``liquid``      – 可投资资产（基金、股票、存款），提款只从这里出；
``home_value``  – 自住房市值，减去 ``mortgage`` 得到房产净值。

总净资产 = liquid + home_value − mortgage。退休破产只看 liquid：
房子可以住，但不能当饭吃。
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
import math
import random
import statistics
from typing import Dict, List, Tuple


ASSET_RETURN = {"conservative": 0.045, "balanced": 0.065, "aggressive": 0.085}
ASSET_VOL = {"conservative": 0.065, "balanced": 0.115, "aggressive": 0.185}
PORTFOLIOS = {
    "conservative": {"stocks": 0.30, "bonds": 0.60, "cash": 0.10},
    "balanced": {"stocks": 0.60, "bonds": 0.35, "cash": 0.05},
    "aggressive": {"stocks": 0.85, "bonds": 0.10, "cash": 0.05},
}


@dataclass
class EventConfig:
    unemployment_probability: float = 0.06
    unemployment_years: int = 1
    medical_probability: float = 0.04
    medical_cost: float = 45_000.0
    home_purchase_age: int = 0
    home_down_payment: float = 0.0
    windfall_probability: float = 0.01
    windfall_amount: float = 100_000.0
    crisis_probability: float = 0.04
    crisis_drawdown: float = -0.25


@dataclass
class HousingConfig:
    """购房/租房模块。``enabled=False`` 时完全不影响旧结果。"""

    enabled: bool = False
    buy_age: int = 30
    price_per_sqm: float = 60_000.0
    area: float = 90.0
    rent_area: float = 0.0  # 租房面积；0 表示与购房面积一致
    down_payment_ratio: float = 0.30
    mortgage_rate: float = 0.0305
    mortgage_years: int = 30
    rent_yield: float = 0.018
    appreciation: float = 0.0
    maintenance_rate: float = 0.010
    sell_age: int = 0
    transaction_cost: float = 0.02
    down_payment_support: float = 0.0  # 家庭首付支持（一次性赠与）
    # 居住支出在人行消费支出中的占比（城镇 2024：8008 / 34557 = 23.2%）。
    # 租金/月供替换这部分，而不是在原有消费之上再叠加一份住房开支。
    housing_share_of_expenses: float = 0.232

    @property
    def total_price(self) -> float:
        return self.price_per_sqm * self.area


@dataclass
class SimulationConfig:
    current_age: int = 30
    life_expectancy: int = 90
    retirement_age: int = 55
    initial_wealth: float = 500_000.0
    annual_income: float = 240_000.0
    annual_expenses: float = 150_000.0
    income_growth: float = 0.03
    # 分段收入增速：[(起始年龄, 年增速), ...]，用于刻画"前期快后期慢"等人生策略。
    # 为空时退回常量 income_growth。
    income_growth_schedule: List[Tuple[int, float]] = field(default_factory=list)
    inflation: float = 0.025
    # 消费对收入增长的跟随程度：0 = 只随通胀，1 = 完全跟随收入。
    # 收入涨了但支出不动，会把储蓄率推到不现实的高度。
    expense_growth_link: float = 0.0
    retirement_expense_ratio: float = 0.90
    # Optional career entry: at ``career_start_age`` income and expenses jump to
    # the given values (used for students whose current income is family support
    # rather than a salary).  Zero disables the jump.
    career_start_age: int = 0
    career_income: float = 0.0
    career_expenses: float = 0.0
    portfolio: str = "balanced"
    mode: str = "finite"  # finite or perpetual
    withdrawal_strategy: str = "adaptive"  # fixed, percentage, adaptive
    n_paths: int = 2_000
    seed: int = 7
    events: EventConfig = field(default_factory=EventConfig)
    housing: HousingConfig = field(default_factory=HousingConfig)


def _normal(rng: random.Random, mean: float, std: float) -> float:
    return rng.gauss(mean, std)


def _portfolio_return(rng: random.Random, portfolio: str, crisis: bool) -> float:
    mean = ASSET_RETURN.get(portfolio, ASSET_RETURN["balanced"])
    vol = ASSET_VOL.get(portfolio, ASSET_VOL["balanced"])
    # A one-factor shock gives a simple stock/bond correlation structure while
    # keeping the model inspectable and deterministic under a seed.
    market = _normal(rng, mean, vol)
    if crisis:
        market += -0.20
    return max(-0.95, market)


def annual_mortgage_payment(principal: float, rate: float, years: int) -> float:
    """等额本息年供。rate 为年利率，years 为贷款年限。"""
    if principal <= 0 or years <= 0:
        return 0.0
    if rate <= 0:
        return principal / years
    monthly_rate = rate / 12.0
    months = years * 12
    monthly = principal * monthly_rate / (1 - (1 + monthly_rate) ** (-months))
    return monthly * 12


def _event_cashflows(cfg: SimulationConfig, age: int, rng: random.Random) -> Tuple[float, float, List[str]]:
    e = cfg.events
    income_delta, expense_delta, labels = 0.0, 0.0, []
    # 在校阶段没有"失业"可言（收入是家庭支持），入职后才开始承担失业风险。
    working = (not cfg.career_start_age) or age >= cfg.career_start_age
    if working and rng.random() < e.unemployment_probability:
        income_delta -= cfg.annual_income * min(1.0, e.unemployment_years / 1.0)
        labels.append("unemployment")
    if rng.random() < e.medical_probability:
        expense_delta += e.medical_cost
        labels.append("medical")
    if e.home_purchase_age and age == e.home_purchase_age and not cfg.housing.enabled:
        expense_delta += e.home_down_payment
        labels.append("home_purchase")
    if rng.random() < e.windfall_probability:
        income_delta += e.windfall_amount
        labels.append("windfall")
    crisis = rng.random() < e.crisis_probability
    if crisis:
        labels.append("market_crisis")
    return income_delta, expense_delta, labels


def retirement_withdrawal_request(
    strategy: str, liquid: float, reference_balance: float, fixed_budget: float
) -> float:
    """Return the policy's requested withdrawal before settling obligations."""
    if strategy == "percentage":
        return max(0.0, liquid * 0.04)
    if strategy == "adaptive":
        rate = 0.035 if liquid < reference_balance else 0.045
        return max(0.0, liquid * rate)
    return fixed_budget


def simulate_path(cfg: SimulationConfig, seed: int | None = None) -> Dict[str, object]:
    rng = random.Random(cfg.seed if seed is None else seed)
    h = cfg.housing
    housing_on = bool(h.enabled and h.total_price > 0 and h.mortgage_years > 0)

    home_price = h.total_price if housing_on else 0.0
    down_payment = home_price * h.down_payment_ratio
    # 家庭支持先补首付，超出部分直接抵扣贷款本金
    support_for_down = min(h.down_payment_support, down_payment)
    support_for_loan = min(h.down_payment_support - support_for_down,
                           max(0.0, home_price - down_payment))
    loan_principal = home_price - down_payment - support_for_loan
    annual_payment = annual_mortgage_payment(loan_principal, h.mortgage_rate, h.mortgage_years)

    liquid = float(cfg.initial_wealth)
    home_value = 0.0
    mortgage = 0.0
    bought = False
    sold = False
    cannot_afford = False

    income = float(cfg.annual_income)
    expenses = float(cfg.annual_expenses)
    rows: List[Dict[str, object]] = []
    freedom_age = None
    ruined = False
    ruined_retired = False
    peak = liquid
    max_drawdown = 0.0
    # 在校阶段的"净值为 0"不是投资回撤，从入职那年起才统计
    drawdown_start_age = cfg.career_start_age or cfg.current_age

    for age in range(cfg.current_age, cfg.life_expectancy + 1):
        retired = age >= cfg.retirement_age
        if cfg.career_start_age and age == cfg.career_start_age:
            if cfg.career_income > 0:
                income = cfg.career_income
            if cfg.career_expenses > 0:
                expenses = cfg.career_expenses

        income_delta, expense_delta, labels = _event_cashflows(cfg, age, rng)

        current_income = 0.0 if retired else max(0.0, income + income_delta)

        # expenses 已经按通胀逐年增长（循环末尾统一更新），这里不再乘一次
        base_living = expenses * (cfg.retirement_expense_ratio if retired else 1.0)

        housing_cost = 0.0
        if housing_on:
            # 卖房：把房产净值变现成可投资资产（可留作养老）
            if h.sell_age and bought and not sold and age == h.sell_age:
                liquid += home_value * (1 - h.transaction_cost) - mortgage
                home_value, mortgage = 0.0, 0.0
                bought, sold = False, True
                labels.append("sell_home")

            if not bought and not sold and not cannot_afford and age >= h.buy_age:
                available = liquid + support_for_down
                if available >= down_payment:
                    liquid = available - down_payment
                    home_value = home_price
                    mortgage = loan_principal
                    bought = True
                    labels.append("buy_home")
                else:
                    cannot_afford = True
                    labels.append("cannot_afford")

            if bought:
                debt_service = annual_payment if mortgage > 0 else 0.0
                housing_cost = debt_service + home_value * h.maintenance_rate
                interest = mortgage * h.mortgage_rate
                principal_paid = max(0.0, annual_payment - interest)
                mortgage = max(0.0, mortgage - principal_paid)
                home_value *= (1.0 + h.appreciation)
            else:
                rent_floor = h.rent_area if h.rent_area > 0 else h.area
                housing_cost = (h.price_per_sqm * rent_floor) * h.rent_yield * (1.0 + cfg.inflation) ** (age - cfg.current_age)
                labels.append("rent")

        # 消费篮子里本来就含居住项：用真实住房成本替换它，而不是再叠加一份
        living = base_living
        if housing_on:
            living = base_living * (1.0 - h.housing_share_of_expenses) + housing_cost
        current_expenses = living + expense_delta

        if retired:
            withdrawal = retirement_withdrawal_request(
                cfg.withdrawal_strategy, liquid, cfg.initial_wealth, current_expenses
            )
            # 房贷/租金是合同支出，不能被 guardrail 砍掉；其余消费按提款额走
            outflow = max(withdrawal, housing_cost) + expense_delta
            cashflow = -outflow + income_delta
        else:
            cashflow = current_income - current_expenses

        crisis = "market_crisis" in labels
        r = _portfolio_return(rng, cfg.portfolio, crisis)
        before_return = max(0.0, liquid + cashflow)
        liquid = before_return * (1.0 + r)
        if liquid <= 0:
            ruined = True
            if age >= cfg.retirement_age:
                ruined_retired = True
            liquid = 0.0

        net_worth = liquid + home_value - mortgage
        if age >= drawdown_start_age:
            peak = max(peak, net_worth)
            max_drawdown = max(max_drawdown, (peak - net_worth) / peak if peak else 0.0)
        if freedom_age is None and age < cfg.retirement_age and liquid >= (current_expenses / max(0.01, ASSET_RETURN[cfg.portfolio])):
            freedom_age = age
        rows.append({
            "age": age, "wealth": liquid, "net_worth": net_worth,
            "home_value": home_value, "mortgage": mortgage,
            "return": r, "income": current_income, "expenses": current_expenses,
            "housing_cost": housing_cost, "cashflow": cashflow,
            "events": ",".join(labels), "retired": retired,
        })
        growth = cfg.income_growth
        for start_age, rate in cfg.income_growth_schedule:
            if age >= start_age:
                growth = rate
        income *= 1.0 + growth
        expense_growth = cfg.inflation + cfg.expense_growth_link * max(0.0, growth - cfg.inflation)
        expenses *= 1.0 + expense_growth

    return {"rows": rows, "ruined": ruined, "ruined_retired": ruined_retired,
            "terminal_wealth": liquid, "terminal_net_worth": liquid + home_value - mortgage,
            "home_equity": home_value - mortgage, "bought": bought,
            "freedom_age": freedom_age, "max_drawdown": max_drawdown}


def run_monte_carlo(cfg: SimulationConfig) -> Dict[str, object]:
    paths = [simulate_path(cfg, cfg.seed + i) for i in range(cfg.n_paths)]
    terminals = [float(p["terminal_wealth"]) for p in paths]
    net_worths = [float(p["terminal_net_worth"]) for p in paths]
    freedoms = [p["freedom_age"] for p in paths if p["freedom_age"] is not None]
    ruined = sum(bool(p["ruined"]) for p in paths)
    ruined_retired = sum(bool(p["ruined_retired"]) for p in paths)

    def pct(values: List[float], q: float) -> float:
        if not values:
            return 0.0
        xs = sorted(values)
        idx = min(len(xs) - 1, max(0, int(q * (len(xs) - 1))))
        return xs[idx]

    # 逐年龄取中位数：比"取第 N/2 条路径"更稳健，也是图表的默认口径
    n_years = len(paths[0]["rows"])
    keys = ("wealth", "net_worth", "home_value", "mortgage", "return", "income",
            "expenses", "housing_cost", "cashflow")
    median_path = []
    proxy_rows = paths[len(paths) // 2]["rows"]
    for i in range(n_years):
        row = {"age": proxy_rows[i]["age"]}
        for key in keys:
            values = sorted(float(p["rows"][i][key]) for p in paths)
            row[key] = statistics.median(values)
        row["events"] = proxy_rows[i]["events"]
        row["retired"] = proxy_rows[i]["retired"]
        median_path.append(row)

    return {
        "config": asdict(cfg),
        "n_paths": cfg.n_paths,
        "ruin_probability": ruined / max(1, cfg.n_paths),
        "retirement_ruin_probability": ruined_retired / max(1, cfg.n_paths),
        "terminal_wealth_mean": statistics.fmean(terminals),
        "terminal_wealth_median": statistics.median(terminals),
        "terminal_wealth_p10": pct(terminals, 0.10),
        "terminal_wealth_p90": pct(terminals, 0.90),
        "terminal_net_worth_median": statistics.median(net_worths),
        "terminal_net_worth_p10": pct(net_worths, 0.10),
        "terminal_net_worth_p90": pct(net_worths, 0.90),
        "home_equity_median": statistics.median([float(p["home_equity"]) for p in paths]),
        "bought_share": sum(bool(p["bought"]) for p in paths) / max(1, cfg.n_paths),
        "freedom_age_median": statistics.median(freedoms) if freedoms else None,
        "freedom_age_p10": pct([float(x) for x in freedoms], 0.10) if freedoms else None,
        "freedom_age_p90": pct([float(x) for x in freedoms], 0.90) if freedoms else None,
        "max_drawdown_mean": statistics.fmean([float(p["max_drawdown"]) for p in paths]),
        "median_path": median_path,
    }


def config_from_dict(data: Dict[str, object]) -> SimulationConfig:
    data = dict(data)
    events = EventConfig(**data.pop("events", {}))
    housing = HousingConfig(**data.pop("housing", {}))
    return SimulationConfig(events=events, housing=housing, **data)
