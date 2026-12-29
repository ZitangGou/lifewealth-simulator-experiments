import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoute, project, fork, BASE_BALANCE, TARGET, SCENARIOS, previewScenario, accountSnapshot } from '../app/variations-model.mjs';
import { applyScenario } from '../app/variations-forms.mjs';
import { newSandbox, advanceSandbox } from '../app/sandbox.mjs';

test('applying a preset uses a real branch and preserves the settled original', () => {
  const original = advanceSandbox(newSandbox(undefined, 42, { externalEvents: [] }), 1);
  const alternative = applyScenario(original, SCENARIOS[0]);
  assert.equal(alternative.route.age, original.route.age);
  assert.equal(alternative.route.revealed, original.route.revealed);
  assert.deepEqual(alternative.branches, [original.route]);
  assert.deepEqual(alternative.route.actions.map(({ type, age }) => [type, age]), [['expense', 38], ['income', 41]]);
  assert.deepEqual(original.route.actions, []);
});

test('the reference scenario reaches $6.2M at 62, including both milestones once', () => {
  const rows = project(createRoute());
  assert.equal(rows[0].closing, BASE_BALANCE);
  assert.equal(rows.at(-1).age, 62);
  assert.ok(Math.abs(rows.at(-1).closing - TARGET) < 30);
  assert.deepEqual(rows.flatMap(row => row.events).map(event => event.amount), [420000, -180000]);
  for (const row of rows.slice(1)) {
    assert.equal(row.closing, row.opening + row.growth + row.saving + row.events.reduce((sum, event) => sum + event.amount, 0));
  }
});

test('a future expense changes its own year and all subsequent balances', () => {
  const route = createRoute();
  route.rate = 0;
  route.saving = 0;
  route.events = [{ age: 36, amount: -50000 }];
  const rows = project(route, 37);
  assert.deepEqual(rows.map(row => row.closing), [310000, 310000, 260000, 260000]);
});

test('a variation keeps its branch age and owns an independent copy of milestones', () => {
  const original = createRoute();
  original.age = 38;
  const variation = fork(original, 'Variation 1');
  variation.events[0].amount = 0;
  variation.saving = 0;
  variation.age++;
  assert.equal(variation.start, 38);
  assert.equal(original.age, 38);
  assert.equal(original.events[0].amount, 420000);
  assert.notEqual(project(original).at(-1).closing, project(variation).at(-1).closing);
});

test('scenario previews preserve the original and calculate terminal impact from cash flows', () => {
  const route = createRoute();
  const before = structuredClone(route);
  const preview = previewScenario(route, SCENARIOS[0]);
  const expected = -95000 * 1.07 ** 24 + 580000 * 1.07 ** 21;
  assert.ok(preview.applicable);
  assert.ok(Math.abs(preview.difference - expected) < .001);
  assert.deepEqual(route, before);
  assert.equal(preview.route.events.length, 4);
  assert.equal(previewScenario(preview.route, SCENARIOS[0]).total, preview.total);
  const switched = previewScenario(preview.route, SCENARIOS[1]);
  assert.equal(switched.route.events.length, 4);
  assert.ok(switched.route.events.every(event => event.scenario !== 'sabbatical'));
});

test('applying scenarios cannot rewrite past years or add events beyond retirement', () => {
  const route = createRoute();
  route.age = 37;
  assert.equal(previewScenario(route, SCENARIOS[0]).applicable, true);
  assert.equal(previewScenario(route, SCENARIOS[1]).applicable, false);
  route.retirement = 40;
  assert.equal(previewScenario(route, SCENARIOS[0]).applicable, false);
});

test('account subtotals reconcile with net worth and follow the simulated year', () => {
  const route = createRoute();
  const initial = accountSnapshot(route);
  assert.equal(initial.checking, 28000);
  assert.equal(initial.savings, 52000);
  assert.equal(initial.portfolio, 185000);
  assert.equal(initial.retirement, 80000);
  for (const age of [34, 37, 46, 62]) {
    route.age = age;
    const value = accountSnapshot(route);
    assert.equal(value.net, Math.round(project(route, age).at(-1).closing));
    assert.equal(value.assets, value.checking + value.savings + value.portfolio + value.retirement);
    assert.equal(value.net, value.assets - value.liabilities);
  }
  const sample = accountSnapshot(route, 'actual');
  assert.equal(sample.net, 294400);
  assert.equal(sample.assets - sample.liabilities, sample.net);
});
