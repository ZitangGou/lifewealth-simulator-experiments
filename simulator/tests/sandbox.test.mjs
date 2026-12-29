import { test } from "node:test";
import assert from "node:assert/strict";
import {
  advanceSandbox, forkSandbox, goalProgress, newSandbox, restoreSandbox,
  previewSandboxSettlement, revealSandbox, sandboxView, selectSandboxRoute, settleSandboxYear, simulate, stressSandbox,
} from "../app/sandbox.mjs";

test("the same opening produces the same outside events on both routes after a rewind", () => {
  let state = newSandbox();
  state = advanceSandbox(state, 5);
  assert.equal(state.route.age, 34);
  assert.equal(sandboxView(state).last.surprise.name, "家里临时需要一笔钱");
  const fork = forkSandbox(state, 31);
  assert.equal(fork.route.age, 31);
  assert.equal(fork.branches[0].age, 34);
  const variant = { ...fork.route, actions: [{ id: 1, type: "expense", age: 31, amount: 10_000, years: 3 }] };
  const original = simulate(fork.opening, fork.branches[0], fork.seed, 33);
  const changed = simulate(fork.opening, variant, fork.seed, 33);
  assert.deepEqual(changed.at(-1).surprise, original.at(-1).surprise);
  assert.deepEqual(changed.map(({ extra }) => extra), [0, -10_000, -10_000, -10_000]);
  assert.ok(changed.at(-1).liquid < original.at(-1).liquid);
  assert.equal(selectSandboxRoute(fork, fork.branches[0].id).route.age, 34);
  assert.deepEqual(restoreSandbox(JSON.stringify(fork)), fork);
});

test("investment weights change returns and asset balances without changing the market", () => {
  const state = newSandbox();
  const cash = { actions: [{ id: 1, type: "allocation", age: 30, stock: 0, bond: 0 }] };
  const stocks = { actions: [{ id: 1, type: "allocation", age: 30, stock: 1, bond: 0 }] };
  const [cashYear] = simulate(state.opening, cash, state.seed, 30);
  const [stockYear] = simulate(state.opening, stocks, state.seed, 30);
  assert.equal(cashYear.balances.stock, 0);
  assert.equal(cashYear.investedGain, 0);
  assert.equal(stockYear.balances.cash, 0);
  assert.deepEqual(cashYear.market, stockYear.market);
  assert.notEqual(cashYear.liquid, stockYear.liquid);
});

test("retirement, home purchase and multiple goals depend on the actions actually executed", () => {
  const state = newSandbox();
  const route = { ...state.route, actions: [
    { id: 1, type: "buy", age: 35, price: 400_000, down: 180_000, rate: 0, maintenance: 6_000, term: 10 },
    { id: 2, type: "retire", age: 64 },
  ] };
  const rows = simulate(state.opening, route, state.seed, 66);
  assert.equal(rows.find(({ age }) => age === 35).installment, 22_000);
  assert.equal(rows.find(({ age }) => age === 64).wages, 0);
  assert.equal(rows.find(({ age }) => age === 64).pension, 120_000);
  assert.ok(goalProgress({ kind: "home", age: 36 }, rows).reached);
  assert.ok(goalProgress({ kind: "retire", age: 65 }, rows).reached);
});

test("the capital threshold funds at least 90% of the same stress scenarios", () => {
  const state = newSandbox();
  const route = { ...state.route, actions: [{ id: 1, type: "expense", age: 30, amount: 900_000, years: 1 }] };
  const base = stressSandbox(state, route, 24);
  assert.equal(base.earliest, 30);
  assert.ok(base.required > state.opening.assets);
  const funded = stressSandbox({ ...state, opening: { ...state.opening, assets: base.required } }, route, 24);
  assert.ok(funded.passed / funded.trials >= 0.9);
});

test("studies, housing and retirement share one ledger and a branch can repair an ongoing shortfall", () => {
  const state = newSandbox({ ...newSandbox().opening, assets: 120_000, salary: 100_000,
    living: 50_000, rent: 10_000, stock: 0, bond: 0, end: 65, pension: 65_000 }, 42, {
    externalEvents: [{ type: "expense", name: "家庭照护", age: 33, amount: 160_000, years: 1 }],
  });
  const [education, home, retire] = state.route.goals = [
    { kind: "cash", name: "进修资金", age: 31, amount: 190_000 },
    { kind: "home", name: "住房", age: 35 },
    { kind: "retire", name: "退休", age: 60 },
  ];
  state.route.actions = [
    { id: 1, type: "expense", age: 32, name: "在职进修", amount: 100_000, years: 2 },
    { id: 2, type: "buy", age: 35, price: 180_000, down: 80_000, term: 10, rate: 0, maintenance: 5_000 },
    { id: 3, type: "retire", age: 60 },
  ];
  const studies = advanceSandbox(state, 10);
  assert.equal(studies.route.age, 33);
  assert.ok(goalProgress(education, sandboxView(studies).rows).reached);
  const stopped = advanceSandbox(studies, 5);
  const stoppedRows = sandboxView(stopped);
  assert.equal(stopped.route.age, 33);
  assert.equal(stoppedRows.gap.gap, 80_000);
  assert.equal(stoppedRows.gap.liquid, undefined);
  const dueToday = { kind: "cash", age: 33, amount: 100_000 };
  assert.deepEqual(goalProgress(dueToday, stoppedRows.rows), {
    value: 140_000, reached: false, due: true, status: "blocked", asOfAge: 32,
  });
  assert.equal(goalProgress(home, stoppedRows.rows).status, "blocked");
  const fork = forkSandbox(stopped, 32);
  const delayed = { ...fork.route, actions: fork.route.actions.map((action) =>
    action.type === "retire" ? { ...action, age: 62 } : action) };
  assert.equal(simulate(fork.opening, delayed, fork.seed, 65, false, fork).at(-1).gap, 80_000);

  let repaired = { ...fork, route: { ...fork.route, actions: [...fork.route.actions,
    { id: 4, type: "income", age: 33, amount: 100_000, name: "进修资助" }] } };
  while (repaired.route.age <= repaired.opening.end) {
    const next = advanceSandbox(repaired, 35);
    assert.ok(next.route.age > repaired.route.age, "the branch should settle every remaining year");
    repaired = next;
  }
  const { rows } = sandboxView(repaired);
  assert.deepEqual(rows.slice(0, 3), stoppedRows.rows.slice(0, 3));
  const [educationYear, gapYear, after, purchase] = rows.slice(2, 6);
  assert.equal(educationYear.extra, -100_000);
  assert.equal(gapYear.extra, 0);
  assert.equal(gapYear.eventFlows.length, 3);
  assert.deepEqual(gapYear.eventFlows.filter(({ source }) => source === "external"),
    stoppedRows.gap.eventFlows.filter(({ source }) => source === "external"));
  assert.equal(gapYear.liquid, 20_000);
  assert.equal(after.extra, 0);
  assert.equal(purchase.housingTransaction, -80_000);
  assert.equal(purchase.installment, 10_000);
  assert.equal(purchase.liquid, 15_000);
  assert.ok([education, home, retire].every((goal) => goalProgress(goal, rows).reached));
  assert.deepEqual(sandboxView(selectSandboxRoute(repaired, stopped.route.id)), stoppedRows);
  assert.deepEqual(restoreSandbox(JSON.stringify(repaired)), repaired);
});

test("a revealed work interruption has one trigger across routes and uses each route's actual wages", () => {
  const initial = newSandbox({ ...newSandbox().opening, age: 36, assets: 1_000_000, stock: 0, bond: 0 });
  const ready = advanceSandbox(initial, 2);
  const revealed = revealSandbox(ready, 3);
  const pending = revealed.route.pendingSettlement;
  assert.deepEqual(pending, { phase: "revealed", age: 38, eventIds: ["generated:1842:38"] });
  assert.equal(revealed.route.age, 38);
  assert.equal(sandboxView(revealed).latest.age, 37);
  assert.equal(revealSandbox(revealed, 5), revealed);
  const original = previewSandboxSettlement(revealed).row;
  assert.deepEqual(original.surprise.effect, { basis: "wages", wages: 240_000, rate: 0.5 });
  assert.equal(original.surprise.change, -120_000);

  const forked = forkSandbox(revealed, 37);
  assert.equal(forked.route.pendingSettlement, undefined);
  assert.deepEqual(restoreSandbox(JSON.stringify(forked)), forked);
  assert.deepEqual(selectSandboxRoute(forked, revealed.route.id).route.pendingSettlement, pending);
  const retry = (action) => revealSandbox({ ...forked, route: { ...forked.route, actions: [{ id: 1, age: 38, ...action }] } }, 2);
  const lowerWages = retry({ type: "work", amount: 120_000 });
  assert.deepEqual(lowerWages.route.pendingSettlement, pending);
  assert.deepEqual(previewSandboxSettlement(lowerWages).row.eventTriggers, original.eventTriggers);
  assert.equal(previewSandboxSettlement(lowerWages).row.surprise.change, -60_000);
  const retired = retry({ type: "retire" });
  assert.deepEqual(retired.route.pendingSettlement, pending);
  assert.equal(previewSandboxSettlement(retired).row.surprise, null);
  assert.equal(settleSandboxYear(retired).route.age, 39);
});

test("settlement leaves a shortfall pending and a retry posts the recurring event only once per year", () => {
  const initial = newSandbox({ ...newSandbox().opening, assets: 2_000, salary: 0, living: 0, rent: 0,
    stock: 0, bond: 0 }, 42, { externalEvents: [{ type: "expense", name: "照护费", age: 31, amount: 3_000, years: 2 }] });
  const revealed = revealSandbox(initial, 5);
  const pending = { phase: "revealed", age: 31, eventIds: ["external:1"] };
  assert.deepEqual(sandboxView(revealed).pendingSettlement, pending);
  assert.equal(sandboxView(revealed).gap, null);
  assert.equal(previewSandboxSettlement(revealed).row.gap, 1_000);
  const failed = settleSandboxYear(revealed);
  assert.deepEqual(failed.route.pendingSettlement, { ...pending, phase: "gap" });
  assert.equal(sandboxView(failed).gap.gap, 1_000);
  const saved = restoreSandbox(JSON.stringify(failed));
  const repaired = { ...saved, route: { ...saved.route, actions: [{ id: 1, type: "income", age: 31, amount: 4_000 }] } };
  assert.equal(previewSandboxSettlement(repaired).row.liquid, 3_000);
  const settled = settleSandboxYear(repaired);
  assert.equal(settled.route.pendingSettlement, undefined);
  assert.equal(settleSandboxYear(settled), settled);
  const next = revealSandbox(settled, 1);
  assert.equal(next.route.age, 33);
  const care = sandboxView(next).rows.filter((row) => row.age >= 31).map((row) =>
    row.eventFlows.filter((event) => event.eventId === "external:1").map((event) => event.change));
  assert.deepEqual(care, [[-3_000], [-3_000]]);
});

test("the settlement interface can resume a version 1 save containing the UI pending event", () => {
  const reached = advanceSandbox(newSandbox(), 3);
  const legacy = { ...reached, route: { ...reached.route, pendingEvent: { name: "旧 UI 事件", change: -45_000 } } };
  const restored = restoreSandbox(JSON.stringify(legacy));
  assert.deepEqual(restored, legacy);
  const upgraded = revealSandbox(restored, 5);
  assert.equal(upgraded.route.pendingEvent, undefined);
  assert.deepEqual(upgraded.route.pendingSettlement, { phase: "revealed", age: 33, eventIds: ["generated:1842:33"] });
  assert.equal(previewSandboxSettlement(upgraded).row.surprise.name, "家里临时需要一笔钱");
  assert.equal(settleSandboxYear(upgraded).route.age, 34);
});
