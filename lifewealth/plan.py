import math
from dataclasses import asdict, dataclass, field, replace
from numbers import Real

from .china import PRESET as CN_PRESET
from .risks import PRESET

VERSION = "1.1"
DATA_VERSION = "US1928-2025-32cad726"
CN_DATA_VERSION = "CN2016-2025-7d74dff1"


@dataclass(frozen=True)
class Event:
    key: str
    kind: str
    start: int
    end: int
    amount: float
    probability: float = 1.0
    duration: int = 1
    repeat: bool = False


@dataclass(frozen=True)
class Plan:
    age: int = 30
    stop: int = 50
    end: int = 90
    assets: float = 100000.0
    salary: float = 75000.0
    growth: float = 0.0
    working: float = 30000.0
    basic: float = 30000.0
    extra: float = 0.0
    rent: float = 12000.0
    owner: bool = False
    home_value: float = 0.0
    upkeep: float = 4000.0
    pension: float = 0.0
    pension_age: int = 65
    goal: str = "spend"
    floor: float = 0.0
    target: float = 0.9
    market: str = "US"
    real_rate: float = 0.025
    stock: float = 0.6
    portfolio: str = "fixed"
    risk: float = 4.0
    withdrawal: str = "fixed"
    rate: float = 0.04
    cut: float = 0.2
    paths: int = 2000
    seed: int = 42
    block: int = 5
    events: tuple[Event, ...] = field(default_factory=tuple)

    risk_preset: str = "manual"
    cn_spell_months: int = 6
    cn_second_share: float = 0.0
    cn_employee_members: int = 1
    cn_resident_members: int = 0

    def validate(self):
        def require(ok, message):
            if not ok:
                raise ValueError(message)

        for key, default in asdict(Plan()).items():
            val = getattr(self, key)
            if isinstance(default, bool):
                require(type(val) is bool, key + " 须为布尔值")
            elif isinstance(default, int):
                require(type(val) is int, key + " 须为整数")
            elif isinstance(default, float):
                require(
                    isinstance(val, Real)
                    and not isinstance(val, bool)
                    and math.isfinite(val),
                    key + " 须为有限数值",
                )
        require(
            0 <= self.age <= self.stop < self.end <= 120,
            "需满足 0 ≤ 当前年龄 ≤ 停工年龄 < 终点 ≤ 120",
        )
        require(
            0 < self.target <= 1
            and 1 <= self.paths <= 10000
            and 1 <= self.block <= 98
            and 0 <= self.seed < 2**32,
            "成功率、种子、块长或路径数超出范围",
        )
        for key in (
            "assets",
            "salary",
            "working",
            "basic",
            "extra",
            "rent",
            "upkeep",
            "home_value",
            "pension",
            "floor",
            "risk",
        ):
            require(0 <= getattr(self, key) <= 1e14, key + " 金额或参数超出范围")
        require(
            -0.99 <= self.real_rate <= 1
            and -0.99 <= self.growth <= 1
            and 0 <= self.pension_age <= 120,
            "收益、工资增长或养老金年龄超出范围",
        )
        require(
            all(0 <= v <= 1 for v in (self.stock, self.rate, self.cut)),
            "比例应介于 0 和 1",
        )
        require(
            self.goal in ("spend", "preserve", "perpetual")
            and self.market in ("US", "CNY", "CN")
            and self.portfolio in ("fixed", "mpt")
            and self.withdrawal in ("fixed", "ratio", "dynamic"),
            "未知模式或策略",
        )
        require(
            self.market != "CNY" or self.portfolio == "fixed",
            "恒定收益教学情景不估算股债权重",
        )
        require(
            self.risk_preset == "manual"
            or (self.risk_preset == PRESET and self.market == "US")
            or (self.risk_preset == CN_PRESET and self.market == "CN"),
            "人生风险预设与所选市场不匹配",
        )
        if self.market == "CN":
            require(self.block <= 10, "国内连续历史块长最多 10 年")
        if self.risk_preset == CN_PRESET:
            require(self.age >= 16, "湖南家庭预设的起始年龄须至少 16 岁")
            require(
                1 <= self.cn_spell_months <= 36
                and 0 <= self.cn_second_share <= 1
                and min(self.cn_employee_members, self.cn_resident_members) >= 0
                and 1 <= self.cn_employee_members + self.cn_resident_members <= 20,
                "请检查失业期、工资占比和医保人数（合计 1～20 人）",
            )
        keys = set()
        for e in self.events:
            require(
                isinstance(e.key, str)
                and e.key
                and e.key not in keys
                and e.kind in ("job", "ill", "win", "buy", "income", "cost"),
                "事件编号重复或类型无效",
            )
            keys.add(e.key)
            require(
                all(type(v) is int for v in (e.start, e.end, e.duration))
                and type(e.repeat) is bool
                and self.age <= e.start <= e.end < self.end
                and 1 <= e.duration <= 120,
                "事件年龄或持续期无效",
            )
            require(
                all(
                    isinstance(v, Real) and not isinstance(v, bool) and math.isfinite(v)
                    for v in (e.amount, e.probability)
                )
                and 0 <= e.probability <= 1
                and 0 <= e.amount <= 1e14,
                "事件金额或概率无效",
            )
            require(e.kind != "job" or e.amount <= 1, "失业工资损失比例最多 100%")
            require(
                e.kind != "buy"
                or (
                    e.amount > 0
                    and e.start == e.end
                    and e.probability == 1
                    and not e.repeat
                    and e.duration == 1
                ),
                "购房需指定一个确定的交割年龄和正房价",
            )
            require(
                e.kind not in ("income", "cost")
                or (e.probability == 1 and e.duration == 1),
                "定期收支按起止年龄逐年支付",
            )
            require(e.kind != "win" or e.duration == 1, "一次性到账的持续期须为一年")
        require(
            sum(e.kind == "buy" for e in self.events) <= int(not self.owner),
            "仅支持租房家庭的一次购房",
        )
        return self

    def baseline(self):
        """Keep planned cash flows and risks; reserve unexpected windfalls for what-if runs."""
        return replace(self, events=tuple(e for e in self.events if e.kind != "win"))

    def export(self):
        return {
            "model_version": VERSION,
            "data_version": self.data_version,
            "plan": asdict(self),
        }

    @property
    def data_version(self):
        return {"US": DATA_VERSION, "CN": CN_DATA_VERSION, "CNY": "CNY-constant-v1"}[
            self.market
        ]

    @classmethod
    def restore(cls, payload):
        if payload["model_version"] not in ("1.0", VERSION):
            raise ValueError("模型或数据版本不同")
        d = dict(payload["plan"])
        d["events"] = tuple(Event(**e) for e in d.get("events", []))
        plan = cls(**d).validate()
        legacy_constant = (
            plan.market == "CNY" and payload["data_version"] == DATA_VERSION
        )
        if payload["data_version"] != plan.data_version and not legacy_constant:
            raise ValueError("模型或数据版本不同")
        return plan


def example(buy=False):
    p = Plan()
    return replace(p, events=(Event("home", "buy", 40, 40, 300000),)) if buy else p


def china_example():
    return Plan(
        market="CN",
        risk_preset=CN_PRESET,
        age=35,
        stop=55,
        end=90,
        assets=500000.0,
        salary=180000.0,
        working=72000.0,
        basic=72000.0,
        rent=24000.0,
        upkeep=0.0,
        pension=0.0,
        stock=0.4,
        block=2,
        cn_second_share=0.4,
        cn_employee_members=2,
        paths=5000,
    )
