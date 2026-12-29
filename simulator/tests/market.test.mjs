import { test } from "node:test";
import assert from "node:assert/strict";
import dataset from "../app/us-market.json" with { type: "json" };
import { createUsdScenarios } from "../app/market.mjs";
import { advanceSandbox, assessSandbox, forkSandbox, newSandbox, openingDefaults, restoreSandbox,
  sandboxView, simulate } from "../app/sandbox.mjs";

const opening = { ...openingDefaults, currency: "USD", age: 60, end: 89, assets: 0, salary: 0,
  living: 40_000, rent: 0, pension: 0, stock: 0.6, bond: 0.4 };
const scenarios = (method, options) => createUsdScenarios(dataset, { length: 30, method, ...options });

test("product USD interface agrees with the rolling and paired-constant reproducible benchmarks", () => {
  const historical = scenarios("historical");
  const constant = scenarios("paired-constant");
  const state = newSandbox(opening, 42, { marketPath: historical.paths[0] });
  assert.equal(historical.market, "US");
  assert.equal(historical.paths.length, 69);
  assert.equal(historical.paths[0].years[0].year, 1928);
  assert.equal(historical.paths.at(-1).years.at(-1).year, 2025);
  assert.deepEqual(historical.paths.map(({ years }) => years), constant.paths.map(({ years }) => years));
  assert.throws(() => assessSandbox(newSandbox(), state.route, historical), /currency/);
  assert.throws(() => newSandbox(opening, 42, { marketPath: constant.paths[0] }), /retrospective/);

  const rows = (marketPath, route = state.route) => simulate(opening, route, state.seed, 89, true, { marketPath });
  const product = (ledger) => ledger.reduce((total, { factor }) => total * factor, 1);
  const changingMix = { ...state.route, actions: [{ type: "allocation", age: 65, stock: 0.3, bond: 0.5 }] };
  assert.ok(Math.abs(product(rows(historical.paths[0], changingMix)) - product(rows(constant.paths[0], changingMix))) < 1e-10);

  const routes = [state.route, ...[62, 79].map((age) => ({ ...state.route,
    actions: [{ id: 1, type: "expense", age, amount: 100_000 }] }))];
  const benchmark = (market) => routes.map((route) => assessSandbox(state, route, market).required.toFixed(2));
  assert.deepEqual(benchmark(constant), ["755711.17", "848944.47", "807106.64"]);
  assert.deepEqual(benchmark(historical), ["957146.88", "1050107.64", "1027742.10"]);
  const required = assessSandbox(state, state.route, historical).required;
  const funded = { ...state, opening: { ...opening, assets: required } };
  assert.ok(assessSandbox(funded, state.route, historical).observedCoverage >= 0.9);
});

test("bootstrap retains matched return and CPI rows, block order and seed across branches and saves", () => {
  const spec = { seed: 123, blockSize: 7, trials: 20 };
  const sample = scenarios("block-bootstrap", spec);
  assert.deepEqual(sample, scenarios("block-bootstrap", spec));
  assert.notDeepEqual(sample.paths, scenarios("block-bootstrap", { ...spec, seed: 124 }).paths);
  const marketByYear = new Map(dataset.rows.map((row) => [row.year, row]));
  for (const { years } of sample.paths) {
    assert.equal(years.length, 30);
    for (const [index, row] of years.entries()) {
      assert.deepEqual(row, marketByYear.get(row.year));
      if (index % 7) assert.equal(row.year, years[index - 1].year + 1);
    }
  }
  const marketPath = sample.paths[0];
  const externalEvents = [{ type: "expense", age: 61, amount: 1_000, years: 2, name: "care" }];
  const state = newSandbox({ ...opening, assets: 1_000_000 }, 42, { marketPath, externalEvents });
  const advanced = advanceSandbox(state, 5);
  assert.equal(advanced.route.age, 62);
  const first = sandboxView(advanced).rows[0];
  assert.equal(first.surprise, null);
  assert.equal(first.market.cash, 1 / marketPath.years[0].cpiRatio - 1);
  const branch = forkSandbox(advanced, 61);
  const restored = restoreSandbox(JSON.stringify(branch));
  assert.deepEqual(sandboxView(restored).rows, [first]);
  assert.deepEqual(sandboxView(advanceSandbox(restored, 1)), sandboxView(advanced));
  assert.deepEqual(assessSandbox(restored, restored.route, sample), assessSandbox(restored, restored.branches[0], sample));
});
