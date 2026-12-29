export const usdMethods = ["paired-constant", "historical", "block-bootstrap"];

function isMarketRow(row) {
  return row && Number.isInteger(row.year) && Number.isFinite(row.stock) && row.stock > -1
    && Number.isFinite(row.bond) && row.bond > -1 && Number.isFinite(row.cpiRatio) && row.cpiRatio > 0;
}

export function isUsdPath(path, length) {
  return path?.currency === "USD" && usdMethods.includes(path.method) && typeof path.id === "string"
    && Array.isArray(path.years) && path.years.length === length && path.years.every(isMarketRow);
}

export function realMarketYear({ year, stock, bond, cpiRatio }) {
  return { sourceYear: year, cpiRatio, cash: 1 / cpiRatio - 1,
    stock: (1 + stock) / cpiRatio - 1, bond: (1 + bond) / cpiRatio - 1 };
}

export function portfolioFactor(market, stock, bond) {
  return 1 + (1 - stock - bond) * market.cash + stock * market.stock + bond * market.bond;
}

function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ state >>> 15, state | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4_294_967_296;
  };
}

export function createUsdScenarios(dataset, { length, method, seed = 42, blockSize = 5, trials = 5_000 }) {
  const { id, rows } = dataset;
  if (typeof id !== "string" || !Array.isArray(rows) || !rows.length
    || !rows.every((row, i) => isMarketRow(row) && (!i || row.year === rows[i - 1].year + 1))) {
    throw new RangeError("USD market data must contain contiguous annual returns and CPI ratios");
  }
  if (!Number.isInteger(length) || length < 1 || length > rows.length || !usdMethods.includes(method)) {
    throw new RangeError("Invalid USD scenario method or horizon");
  }
  const metadata = { dataset: id, currency: "USD", basis: "constant-purchasing-power", method, length,
    market: "US", from: rows[0].year, to: rows.at(-1).year };
  const makePath = (id, years) => ({ id, currency: "USD", method, years: years.map((row) => ({ ...row })) });
  if (method !== "block-bootstrap") {
    return { ...metadata, paths: Array.from({ length: rows.length - length + 1 }, (_, start) =>
      makePath(String(rows[start].year), rows.slice(start, start + length))) };
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !Number.isInteger(trials) || trials < 1
    || !Number.isInteger(blockSize) || blockSize < 1 || blockSize > length) {
    throw new RangeError("Invalid bootstrap seed, count or block size");
  }
  const random = seededRandom(seed);
  const paths = Array.from({ length: trials }, (_, index) => {
    const years = [];
    while (years.length < length) {
      const start = Math.floor(random() * (rows.length - blockSize + 1));
      years.push(...rows.slice(start, start + Math.min(blockSize, length - years.length)));
    }
    return makePath(String(index + 1), years);
  });
  return { ...metadata, seed, blockSize, generator: "mulberry32", paths };
}
