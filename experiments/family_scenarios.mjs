import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cashFlows, demoPlan, requiredCapital, runPath,
} from "../simulator/app/finance.mjs";

const { market, paths_by_block: pathsByBlock, household_profile: householdProfile } = JSON.parse(readFileSync(0, "utf8"));
// USD opening amounts follow the app's editable demo; the home and pension age
// are illustrative assumptions for this experiment.
const household = householdProfile === "US" ? {
  ...demoPlan, initialAssets: 100_000, salary: 60_000, pensionAge: 67, pension: 24_000,
  livingCosts: 30_000, rent: 16_000, maintenance: 3_200,
  home: { ...demoPlan.home, price: 320_000, down: 64_000, annualRate: 0.05, term: 30 },
  shock: { ...demoPlan.shock, loss: 30_000 },
} : demoPlan;
const { startAge, endAge, initialAssets, reserve } = household;
const search = [40, 65];
const target = 0.9;
const tolerance = 0.005;
const housingModes = ["rent", "buy"];
const retirementAges = [50, 55];
const shocks = [
  { id: "income_loss", loss: household.shock.loss },
  { id: "no_shock", loss: 0 },
];

function planYears(housing, retirementAge, loss) {
  return cashFlows({
    ...household,
    retirementAge,
    pensionAge: Math.max(household.pensionAge, retirementAge),
    home: { ...household.home, buy: housing === "buy" },
    shock: { ...household.shock, loss },
  });
}

function quantile(values) {
  const ranked = [...values].sort((a, b) => a - b);
  return ranked[Math.ceil(target * ranked.length) - 1];
}

// Independent check of the backward recursion using discounted obligations to date.
function discountedRequirement(years, factors, terminal) {
  let discount = 1;
  let netDue = 0;
  let peak = 0;
  for (const [index, year] of years.entries()) {
    netDue += discount * year.netExpense;
    peak = Math.max(peak, netDue);
    discount /= factors[index];
  }
  return Math.max(peak, netDue + terminal * discount);
}

function describeRoute(paths, housing, retirementAge, loss) {
  const years = planYears(housing, retirementAge, loss);
  const offset = retirementAge - startAge;
  const retirementYears = years.slice(offset);
  const initialRequirements = [];
  const retirementRequirements = [];
  const gaps = new Map();
  let passing = 0;
  let preRetirementGaps = 0;
  for (const factors of paths) {
    const outcome = runPath(years, initialAssets, factors, reserve);
    const required = requiredCapital(years, factors, reserve);
    const retirementFactors = factors.slice(offset);
    const requiredAtRetirement = requiredCapital(retirementYears, retirementFactors, reserve);
    assert.ok(Math.abs(required - discountedRequirement(years, factors, reserve)) < tolerance);
    assert.ok(
      Math.abs(
        requiredAtRetirement - discountedRequirement(retirementYears, retirementFactors, reserve),
      ) < tolerance,
    );
    initialRequirements.push(required);
    retirementRequirements.push(requiredAtRetirement);
    assert.equal(outcome.passes, initialAssets >= required - tolerance);
    if (outcome.passes) passing += 1;
    if (outcome.firstGap) {
      const age = outcome.firstGap.age;
      gaps.set(age, (gaps.get(age) ?? 0) + 1);
      if (age < retirementAge) preRetirementGaps += 1;
    }
  }
  const gapAges = [...gaps].sort(([a], [b]) => a - b);
  const gapCount = paths.length - passing;
  let cumulative = 0;
  const typicalFirstGap = gapAges.find(([, count]) => {
    cumulative += count;
    return cumulative >= Math.ceil(gapCount / 2);
  });
  const fromStart = quantile(initialRequirements);
  const atRetirement = quantile(retirementRequirements);
  const fromStartPassed = paths.filter(factors => runPath(years, fromStart, factors, reserve).passes);
  const atRetirementPassed = paths.filter(
    factors => runPath(retirementYears, atRetirement, factors.slice(offset), reserve).passes,
  );
  assert.ok(fromStartPassed.length >= Math.ceil(target * paths.length));
  assert.ok(atRetirementPassed.length >= Math.ceil(target * paths.length));
  return {
    housing,
    retirement_age: retirementAge,
    passing,
    first_gap_median: typicalFirstGap?.[0] ?? null,
    first_gap_counts: Object.fromEntries(gapAges),
    pre_retirement_gaps: preRetirementGaps,
    start_capital: fromStart,
    retirement_capital: atRetirement,
  };
}

function evaluate(paths, loss) {
  const ages = Array.from({ length: search[1] - search[0] + 1 }, (_, i) => search[0] + i);
  const byAge = ages.map(age => {
    const counts = {};
    for (const housing of housingModes) {
      const years = planYears(housing, age, loss);
      counts[housing] = paths.filter(
        factors => initialAssets >= requiredCapital(years, factors, reserve) - tolerance,
      ).length;
    }
    return { age, ...counts };
  });
  const routes = housingModes.flatMap(housing =>
    retirementAges.map(age => describeRoute(paths, housing, age, loss)),
  );
  for (const route of routes) {
    assert.equal(
      route.passing,
      byAge.find(({ age }) => age === route.retirement_age)[route.housing],
    );
  }
  return {
    routes,
    by_age: byAge,
    earliest_age: Object.fromEntries(housingModes.map(housing => [
      housing, byAge.find(row => row[housing] >= Math.ceil(target * paths.length))?.age ?? null,
    ])),
  };
}

function summarizeFamily() {
  return {
    market,
    household,
    target,
    retirement_age_search: search,
    experiments: blocks.map(block => ({
      block,
      scenarios: shocks.map(({ id, loss }) => ({ id, loss, ...evaluate(pathsByBlock[block], loss) })),
    })),
    zero_return: shocks.map(({ id, loss }) => ({
      id,
      routes: housingModes.flatMap(housing => retirementAges.map(age => {
        const years = planYears(housing, age, loss);
        const factors = years.map(() => 1);
        const { passes, firstGap, finalBalance } = runPath(years, initialAssets, factors, reserve);
        return { housing, retirement_age: age, passes, firstGap, finalBalance };
      })),
    })),
  };
}

function retirementHandoff(housing, retirementAge, loss, paths) {
  const years = planYears(housing, retirementAge, loss);
  const offset = retirementAge - startAge;
  const workingYears = years.slice(0, offset);
  const { debt, homeValue } = workingYears.at(-1);
  const outcomes = paths.map(factors => {
    const before = runPath(workingYears, initialAssets, factors, 0);
    if (before.firstGap) return { first_gap_age: before.firstGap.age };

    const fixed = runPath(years, initialAssets, factors, reserve);
    assert.equal(fixed.rows[offset].openingBalance, before.finalBalance);
    return {
      opening_liquid: before.finalBalance,
      fixed_first_gap_age: fixed.firstGap?.age ?? null,
      fixed_terminal_balance: fixed.finalBalance,
    };
  });
  return {
    housing, retirement_age: retirementAge, offset, debt, homeValue,
    retirement_years: years.slice(offset), outcomes,
  };
}

const blocks = [market.main_block_size, 1, 5];
assert.equal(endAge - startAge + 1, pathsByBlock[market.main_block_size][0].length);
if (process.argv[2] === "--retirement-handoff") {
  // One row per block. Paths are identified by their position in this shared batch.
  process.stdout.write(JSON.stringify({ market, household }) + "\n");
  for (const block of blocks) {
    const paths = pathsByBlock[block];
    const scenarios = shocks.map(({ id, loss }) => ({
      id,
      routes: housingModes.flatMap(housing => retirementAges.map(
        age => retirementHandoff(housing, age, loss, paths),
      )),
    }));
    process.stdout.write(JSON.stringify({ block, paths, scenarios }) + "\n");
  }
} else {
  process.stdout.write(JSON.stringify(summarizeFamily(), null, 2) + "\n");
}
