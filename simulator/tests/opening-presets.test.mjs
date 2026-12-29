import assert from "node:assert/strict";
import { test } from "node:test";
import { createSandboxFromPreset, deriveOpeningPreset, listOpeningPresets } from "../app/opening-presets.mjs";
import { forkSandbox, restoreSandbox, revealSandbox, simulate } from "../app/sandbox.mjs";

const rows = (state, through) => simulate(state.opening, state.route, state.seed, through, false, state);

test("all city and life-stage combinations produce editable, restorable CNY openings", () => {
  const { cities, roles } = listOpeningPresets();
  assert.equal(cities.length, 12);
  assert.equal(roles.length, 6);
  for (const city of cities) {
    for (const role of roles) {
      const preset = deriveOpeningPreset(city.id, role.id);
      const state = createSandboxFromPreset(city.id, role.id, { seed: 42 });
      assert.equal(state.opening.currency, "CNY");
      assert.deepEqual(state.opening.preset, { cityId: city.id, roleId: role.id, version: 1 });
      assert.equal(Math.round((state.opening.living + state.opening.rent) * 100), Math.round(preset.reference.annualCosts * 100));
      assert.deepEqual(restoreSandbox(JSON.stringify(state)), state);
    }
  }
  const chengdu = deriveOpeningPreset("chengdu", "professional");
  assert.equal(chengdu.reference.annualIncomeBeforeAdjustment, 90_964.56);
  assert.equal(chengdu.opening.salary, 77_319.87);
  assert.equal(deriveOpeningPreset("beijing", "freelance").opening.eventProfile.work, "variable");
  assert.notEqual(deriveOpeningPreset("shanghai", "professional").opening.salary, chengdu.opening.salary);
});

test("Shanghai undergraduate support ends when the new wage and budget take effect", () => {
  const state = createSandboxFromPreset("shanghai", "student_undergrad", { seed: 42 });
  const actual = rows(state, 22);
  assert.deepEqual(actual.map(({ age, wages, living, housingCost, extra }) => [age, wages, living, housingCost, extra]), [
    [20, 0, 24_261.77, 7_329.08, 23_693.13],
    [21, 0, 24_261.77, 7_329.08, 23_693.13],
    [22, 71_400, 38_512.24, 11_633.90, 0],
  ]);
  const settled = revealSandbox(revealSandbox(revealSandbox(state)));
  assert.equal(settled.route.age, 23);
  const branch = forkSandbox(settled, 21);
  assert.deepEqual(rows(branch, 22), actual);
});

test("explicit budget and career overrides reach the ledger, including when graduation lies beyond the plan", () => {
  const state = createSandboxFromPreset("shanghai", "student_undergrad", {
    seed: 42, opening: { living: 18_000, rent: 2_000, end: 22 }, studentSupport: 25_000,
    career: { age: 24, salary: 80_000 },
  });
  assert.deepEqual(state.route.actions.map(({ type, amount, years }) => [type, amount, years]), [["income", 25_000, 3]]);
  assert.equal(state.route.goals.find(({ kind }) => kind === "retire").age, 22);
  assert.deepEqual(rows(state, 22).map(({ living, housingCost, wages }) => [living, housingCost, wages]),
    [[18_000, 2_000, 0], [18_000, 2_000, 0], [18_000, 2_000, 0]]);
  const working = createSandboxFromPreset("chengdu", "professional", {
    opening: { salary: 90_000, living: 31_000, rent: 12_000, pension: 28_000, eventProfile: undefined }, retirementGoalAge: 57,
  });
  assert.equal(rows(working, 30)[0].wages, 90_000);
  assert.equal(working.opening.pension, 28_000);
  assert.equal(working.route.goals.find(({ kind }) => kind === "retire").age, 57);
  assert.equal(Object.hasOwn(working.opening, "eventProfile"), false);
});

test("student support alone does not qualify for a work interruption", () => {
  const student = createSandboxFromPreset("shanghai", "student_undergrad", {
    seed: 1844, opening: { age: 42, end: 50, eventProfile: { random: true, work: "variable", care: "none" } }, career: null,
  });
  const worker = createSandboxFromPreset("shanghai", "freelance", {
    seed: 1844, opening: { age: 42, end: 50, eventProfile: { random: true, work: "variable", care: "none" } },
  });
  assert.equal(rows(student, 42)[0].wages, 0);
  assert.equal(rows(student, 42)[0].eventTriggers.some(({ kind }) => kind === "job-loss"), false);
  assert.equal(rows(worker, 42)[0].eventTriggers.some(({ kind }) => kind === "job-loss"), true);
});

test("rejects an unknown preset, a USD opening and an invalid student transition", () => {
  assert.throws(() => deriveOpeningPreset("unknown", "professional"), /Unknown city/);
  assert.throws(() => createSandboxFromPreset("shanghai", "professional", { opening: { currency: "USD" } }), /only in CNY/);
  assert.throws(() => createSandboxFromPreset("shanghai", "student_undergrad", { career: { age: 20 } }), /Career start/);
  assert.throws(() => createSandboxFromPreset("shanghai", "student_undergrad", { opening: { salary: 123 } }), /starting salary at zero/);
});
