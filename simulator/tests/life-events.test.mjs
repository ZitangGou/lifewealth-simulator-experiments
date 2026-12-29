import assert from "node:assert/strict";
import { test } from "node:test";
import { actionEndAge, defaultEventProfile, lifeEventFromTemplate, validLifeEvent } from "../app/life-events.mjs";
import {
  forkSandbox, newSandbox, openingDefaults, previewSandboxSettlement, restoreSandbox,
  revealSandbox, sandboxView, settleSandboxYear, simulate,
} from "../app/sandbox.mjs";

const opening = { ...openingDefaults, assets: 1_000_000, salary: 100_000, living: 0, rent: 0, stock: 0, bond: 0 };
const life = (id, kind, age) => ({ id, ...lifeEventFromTemplate(kind, age) });
const ledger = (state, through = state.opening.end) => simulate(state.opening, state.route, state.seed, through, true, state);

test("marriage contributions stop after divorce while a child advances through independent cost stages", () => {
  const state = newSandbox(opening, 42, { externalEvents: [] });
  const marriage = life(1, "marriage", 30);
  const childbirth = life(2, "childbirth", 31);
  const divorce = life(3, "divorce", 32);
  state.route.actions = [marriage, childbirth];
  const before = ledger(state, 31);
  state.route.actions = [marriage, childbirth, divorce];
  const rows = ledger(state, 34);
  assert.deepEqual(rows.slice(0, 2), before);
  const changes = (offset, id) => rows[offset].eventFlows.filter(({ eventId }) => eventId === `route:${id}`).map(({ change }) => change);
  assert.deepEqual(changes(0, 1), [-30_000, 30_000, -12_000]);
  assert.deepEqual(changes(1, 2), [-20_000, -24_000, -25_000]);
  assert.deepEqual(changes(2, 1), []);
  assert.deepEqual(changes(2, 3), [-25_000]);
  assert.deepEqual(changes(2, 2), [-24_000]);
  assert.deepEqual(changes(4, 2), [-12_000]);
  assert.equal(actionEndAge(marriage, state.route.actions), 32);
  assert.deepEqual(previewSandboxSettlement(revealSandbox(state)).upcomingEffects.map(({ startAge, endAge }) =>
    [startAge, endAge]), [[31, 31], [31, 31]]);
  assert.deepEqual(restoreSandbox(JSON.stringify(state)), state);
});

test("a shared family illness pauses at the shortfall and keeps later care costs on every branch", () => {
  const initial = newSandbox({ ...opening, assets: 80_000, living: 100_000 }, 42, {
    externalEvents: [lifeEventFromTemplate("family-illness", 30)],
  });
  const revealed = revealSandbox(initial);
  assert.deepEqual(revealed.route.pendingSettlement, { phase: "revealed", age: 30, eventIds: ["external:1"] });
  const { row, upcomingEffects } = previewSandboxSettlement(revealed);
  assert.deepEqual(row.eventFlows.map(({ change }) => change), [-40_000, -24_000, -20_000]);
  assert.deepEqual(upcomingEffects, [{ name: "家人生病 · 每年照护费用", type: "expense", amount: 24_000,
    startAge: 31, endAge: 32 }]);
  const failed = settleSandboxYear(revealed);
  assert.equal(sandboxView(failed).gap.gap, 4_000);
  const helped = { ...failed, route: { ...failed.route, actions: [{ id: 1, type: "income", name: "家人分担", age: 30, amount: 36_000 }] } };
  const settled = settleSandboxYear(helped);
  assert.equal(sandboxView(settled).latest.liquid, 32_000);
  assert.equal(settled.route.age, 31);
  assert.equal(ledger(settled, 31).at(-1).external, -24_000);
  const branch = forkSandbox(settled, 30);
  const event = previewSandboxSettlement(revealSandbox(branch)).row;
  assert.deepEqual(event.eventTriggers, row.eventTriggers);
  assert.equal(branch.branches[0].age, 31);
});

test("wage losses from overlapping events cannot exceed wages and stop in retirement", () => {
  const state = newSandbox(opening, 42, { externalEvents: [] });
  const event = life(1, "own-illness", 30);
  event.effects = [{ ...event.effects[2], amount: 0.8, years: 2 }];
  state.route.actions = [event, { ...event, id: 2 }, { id: 3, age: 31, type: "retire" }];
  const [working, retired] = ledger(state, 31);
  assert.deepEqual(working.eventFlows.map(({ change }) => change), [-80_000, -20_000]);
  assert.equal(working.cashFlow, 0);
  assert.deepEqual(retired.eventFlows, []);
  assert.equal(retired.wages, 0);
  assert.equal(validLifeEvent({ ...event, effects: [{ ...event.effects[0], amount: 1.1 }] }, 30, 79), false);
});

test("the expanded game mode reveals repeatable multiyear health shocks while old openings keep their path", () => {
  const classic = newSandbox(opening);
  const expanded = newSandbox({ ...opening, expandedEvents: true });
  const classicYear = ledger(classic, 33).at(-1);
  const published = revealSandbox(expanded, 5);
  const row = previewSandboxSettlement(published).row;
  assert.equal(row.eventTriggers[0].kind, "family-illness");
  assert.equal(row.eventTriggers[0].eventId, classicYear.surprise.eventId);
  assert.equal(classicYear.external, -45_000);
  assert.equal(row.external, -84_000);
  assert.equal(ledger(expanded, 34).at(-1).eventFlows.find(({ name }) => name.includes("照护费用")).change, -24_000);
  assert.deepEqual(restoreSandbox(JSON.stringify(published)), published);
});

test("opening assumptions change trigger eligibility while branches replay the same contextual draw", () => {
  const contextual = (patch = {}, seed = 1844) => newSandbox({ ...opening,
    eventProfile: { ...defaultEventProfile, ...patch } }, seed);
  const automatic = (state, age, kind) => ledger(state, age).at(-1).eventTriggers.find((event) =>
    event.source === "generated" && event.kind === kind);
  const initial = contextual();
  const revealed = revealSandbox(initial, 5);
  const event = previewSandboxSettlement(revealed).row.eventTriggers[0];
  assert.equal(event.age, 34);
  assert.equal(event.eventId, "context:1844:34:family-illness");
  assert.equal(event.context.probability, 0.04);
  assert.deepEqual(restoreSandbox(JSON.stringify(revealed)), revealed);
  const branch = forkSandbox(settleSandboxYear(revealed), 34);
  assert.deepEqual(previewSandboxSettlement(revealSandbox(branch)).row.eventTriggers[0], event);
  assert.equal(automatic(contextual({ care: "none" }), 34, "family-illness"), undefined);
  assert.equal(automatic(initial, 42, "job-loss"), undefined);
  const variable = contextual({ work: "variable" });
  assert.equal(automatic(variable, 42, "job-loss").context.probability, 0.08);
  variable.route.actions = [{ type: "retire", id: 1, age: 41 }];
  assert.equal(automatic(variable, 42, "job-loss"), undefined);
  const manual = contextual({ random: false });
  manual.route.actions = [life(1, "family-illness", 34)];
  assert.deepEqual(ledger(manual, 65).flatMap(({ eventTriggers }) => eventTriggers.map(({ eventId }) => eventId)),
    ["route:1"]);
  initial.route.actions = [life(1, "family-illness", 34)];
  assert.deepEqual(ledger(initial, 34).at(-1).eventTriggers.map(({ eventId }) => eventId), ["route:1"]);
});

test("divorce applies the net property adjustment in exact installments and leaves child costs in place", () => {
  const state = newSandbox(opening, 42, { externalEvents: [] });
  const split = { ...life(3, "divorce", 32), division: { pool: 600_000, held: 500_000, share: 0.5, years: 3 } };
  state.route.actions = [life(1, "marriage", 30), life(2, "childbirth", 31), split];
  const rows = ledger(state, 35);
  assert.deepEqual(rows.slice(2).map(({ eventFlows }) => eventFlows.find(({ name }) => name.includes("财产分割付款"))?.change),
    [-66_666.66, -66_666.66, -66_666.68, undefined]);
  assert.equal(rows[2].eventFlows.some(({ eventId }) => eventId === "route:1"), false);
  assert.equal(rows[2].eventFlows.find(({ eventId }) => eventId === "route:2").change, -24_000);
  assert.equal(actionEndAge(split), 35);
  assert.deepEqual(restoreSandbox(JSON.stringify(state)), state);
  state.route.actions[2] = { ...split, division: { ...split.division, held: 100_000, years: 1 } };
  assert.equal(ledger(state, 32).at(-1).eventFlows.find(({ name }) => name.includes("财产分割收款")).change, 200_000);
  assert.equal(validLifeEvent({ ...split, division: { ...split.division, held: 610_000 } }, 30, 79), false);
});
