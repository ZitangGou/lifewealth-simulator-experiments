from functools import lru_cache
from hashlib import sha256
from pathlib import Path

import numpy as np

SNAPSHOT = Path(__file__).resolve().parents[1] / "data/us_annual_returns.csv"
DIGEST = "32cad726987d6441c9a9cba19402eb9ceb0998cabdf1bd5c0c9cccd99812c555"
TRAIN_END = 1975
TRAIN_END_BY_MARKET = {"US": TRAIN_END, "CN": 2020}


@lru_cache
def history(market="US"):
    if market == "CN":
        path = SNAPSHOT.with_name("cn_annual_returns.csv")
        digest = "7d74dff1a686f6ea0e04af5635aea8526c1d77cbca2b76f36e5588bb35041289"
        first_year = 2016
    elif market == "US":
        path, digest, first_year = SNAPSHOT, DIGEST, 1928
    else:
        raise ValueError("未知历史市场")
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError("行情快照校验失败")
    rows = np.genfromtxt(path, names=True, delimiter=",")
    if not np.array_equal(rows["year"], np.arange(first_year, 2026)):
        raise ValueError("年度行情不连续")
    return rows


def actual_assets(rows):
    return np.column_stack(
        [(1 + rows[k]) / (1 + rows["inflation"]) - 1 for k in ("stocks", "bonds")]
    )


def stock_weight(p):
    if p.portfolio == "fixed":
        return p.stock
    rows = history(p.market)
    returns = actual_assets(rows[rows["year"] <= TRAIN_END_BY_MARKET[p.market]])
    stock = np.linspace(0, 1, 101)
    weights = np.column_stack([stock, 1 - stock])
    means = weights @ returns.mean(axis=0)
    variances = np.sum((weights @ np.cov(returns.T)) * weights, axis=1)
    return float(stock[np.argmax(means - p.risk * variances / 2)])


def market_paths(p, *, rolling=False, first_year=None):
    p.validate()
    if p.market == "CNY":
        return np.full((1, p.end - p.age), 1.0 + p.real_rate)
    rows = history(p.market)
    if first_year is not None:
        rows = rows[rows["year"] >= first_year]
        if len(rows) == 0:
            raise ValueError("起始年份超出市场数据范围")
    years = p.end - p.age
    if rolling:
        if years > len(rows):
            raise ValueError("没有覆盖整个期限的完整历史窗口")
        ix = np.arange(len(rows) - years + 1)[:, None] + np.arange(years)
    else:
        if p.block > len(rows):
            raise ValueError("重采样区块长于所选市场样本")
        rng = np.random.Generator(np.random.PCG64(p.seed))
        starts = rng.integers(
            len(rows) - p.block + 1, size=(p.paths, (years + p.block - 1) // p.block)
        )
        ix = (starts[:, :, None] + np.arange(p.block)).reshape(p.paths, -1)[:, :years]
    weight = stock_weight(p)
    gross = (1 + weight * rows["stocks"] + (1 - weight) * rows["bonds"]) / (
        1 + rows["inflation"]
    )
    return gross[ix]
