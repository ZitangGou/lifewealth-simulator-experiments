import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { selectStudyCase } from "../app/lifecycle-study.mjs";
import { compareRetirementPath, settleRetirementYear } from "../app/retirement.mjs";
import { assessSandbox, newSandbox, openingDefaults, simulate } from "../app/sandbox.mjs";

const opening = {
  ...openingDefaults, age: 30, end: 34, assets: 500, salary: 100, living: 60,
  rent: 0, pension: 30, pensionAge: 34, stock: 0, bond: 0,
};
const scenarios = { currency: "CNY", paths: [{ id: "1", seed: 42 }, { id: "2", seed: 51 }] };
const retirement = { id: 3, type: "retire", age: 32 };

test("each policy receives that path's working years balance, and testing preserves the saved route", () => {
  const state = newSandbox(opening, 42, { externalEvents: [] });
  state.route.actions = [retirement];
  const before = structuredClone(state);
  const rows = simulate(opening, state.route, 42, opening.end, true, state);
  const handoff = compareRetirementPath(rows);
  assert.deepEqual(handoff.opening, { age: 32, liquid: 580, debt: 0, home: 0 });

  const baseline = assessSandbox(state, state.route, scenarios);
  const outcome = assessSandbox(state, state.route, scenarios, { compareWithdrawals: true });
  assert.equal(outcome.retirement.reached, 2);
  assert.equal(outcome.retirement.medianOpening, 580);
  assert.equal(outcome.retirement.policies[0].fullBudget, baseline.passed);
  assert.equal(outcome.retirement.policies[1].essential, 2);
  assert.equal(outcome.retirement.policies[1].fullBudget, 0);
  assert.deepEqual(state, before);
});

test("working years can fail early and a retirement goal alone does not start withdrawals", () => {
  const state = newSandbox(opening, 42, { externalEvents: [{ age: 31, type: "expense", name: "Bill", amount: 800 }] });
  const missing = assessSandbox(state, state.route, scenarios, { compareWithdrawals: true }).retirement;
  assert.equal(missing.scheduled, false);
  assert.equal(missing.failedBefore, 0);
  state.route.actions = [retirement];
  const outcome = assessSandbox(state, state.route, scenarios, { compareWithdrawals: true }).retirement;
  assert.equal(outcome.age, 32);
  assert.equal(outcome.failedBefore, 2);
  assert.equal(outcome.reached, 0);
  assert.equal(outcome.medianOpening, null);
});

test("mandatory bills are included once, and pensions and home sale proceeds remain available", () => {
  const fixed = settleRetirementYear("fixed", 200, 200, {
    income: 95, planned: 100, essential: 70, oneOff: 10, factor: 1,
  });
  assert.deepEqual(fixed, { closing: 185, fullBudget: true, essential: true, coverage: 1 });
  const proportional = settleRetirementYear("percentage", 100, 100, {
    income: 10, planned: 100, essential: 60, oneOff: 15, factor: 1,
  });
  assert.equal(proportional.closing, 35);
  assert.equal(proportional.essential, true);
  assert.equal(proportional.fullBudget, false);
});

test("the same selectors expose full results for both households and market histories", () => {
  const read = (file) => JSON.parse(readFileSync(new URL("../app/" + file, import.meta.url), "utf8"));
  const china = read("lifecycle-study-data.json");
  const us = read("lifecycle-study-us-household.json");
  const example = { block: 2, scenario: "income_loss", housing: "buy", age: 55 };
  for (const [market, expected] of [["CN", 3_039], ["US", 3_235]]) {
    assert.equal(selectStudyCase(china, market, example).fixed.passing, expected);
    assert.equal(selectStudyCase(us, market, example).household.pensionAge, 67);
    assert.notEqual(selectStudyCase(us, market, example).fixed.passing, expected);
  }
  for (const data of [china, us]) {
    for (const market of ["CN", "US"]) {
      const experiments = data.markets[market].fixed_plans.experiments;
      for (const { block, scenarios: cases } of experiments) {
        for (const { id: scenario, routes } of cases) {
          for (const { housing, retirement_age: age } of routes) {
            const result = selectStudyCase(data, market, { block, scenario, housing, age });
            assert.equal(result.lifecycle.policies.length, 3);
            assert.equal(result.lifecycle.policies[0].full_budget_completed, result.fixed.passing);
          }
        }
      }
    }
  }
});
