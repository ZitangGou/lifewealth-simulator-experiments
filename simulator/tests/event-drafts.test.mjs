import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmEventDraft, eventContext, previewEventDraft, ruleEventDraft, validateEventDraft } from "../app/event-drafts.mjs";
import { advanceSandbox, newSandbox, openingDefaults, sandboxView } from "../app/sandbox.mjs";
import { modelEventDraft } from "../research/event-model.mjs";

const state = newSandbox({ ...openingDefaults, assets: 25_000, salary: 0, living: 0, rent: 0,
  stock: 0, bond: 0, pension: 0 }, 42, { externalEvents: [] });

test("confirming a monthly draft writes whole-year and partial-year cash flows without changing settled history", () => {
  const before = advanceSandbox(state, 1);
  const draft = ruleEventDraft("今年起每月多花1500元，持续18个月。", eventContext(before));
  assert.equal(draft.events[0].duration, 18);
  const preview = previewEventDraft(before, draft);
  assert.equal(before.route.actions.length, 0);
  assert.deepEqual(preview.impact, {
    before: { firstGap: null, required: 0 },
    after: { firstGap: { age: 32, amount: 2_000 }, required: 27_000 },
  });
  const after = confirmEventDraft(before, preview);
  assert.deepEqual(after.route.actions.map(({ age, amount, years }) => [age, amount, years]),
    [[31, 18_000, 1], [32, 9_000, 1]]);
  assert.deepEqual(sandboxView(after), sandboxView(before));
  assert.throws(() => confirmEventDraft(after, preview), /route changed/);
  assert.throws(() => confirmEventDraft(advanceSandbox(before, 1), preview), /route changed/);
});

test("a partial or invalid draft cannot change the ledger and an incompatible currency needs clarification", () => {
  const context = { ...eventContext(state), retirementAge: null };
  const draft = ruleEventDraft("退休第三年支付5万元；明年收到1万元补贴。", context);
  assert.deepEqual(draft.missing, ["retirementAge"]);
  assert.equal(draft.events.length, 1);
  const preview = previewEventDraft(state, draft);
  assert.equal(preview.canConfirm, false);
  assert.throws(() => confirmEventDraft(state, preview), /missing fields/);
  const [event] = draft.events;
  for (const invalid of [{ age: 29 }, { amount: -1 }, { currency: "USD" }, { duration: 2 }, { unexpected: 1 }]) {
    assert.throws(() => validateEventDraft({ ...draft, events: [{ ...event, ...invalid }] }, context), /Invalid/);
  }
  assert.deepEqual(ruleEventDraft("明年支付2万美元。", context), { events: [], missing: ["currency"] });
  assert.equal(state.route.actions.length, 0);
});

test("English rule drafts distinguish payment direction, retirement age and monthly duration", () => {
  const context = eventContext(state);
  const draft = ruleEventDraft("At age 35, pay 2,000 per month for 2 years; receive 450 yuan in the 3rd year of retirement.", context);
  assert.deepEqual(draft.missing, []);
  assert.deepEqual(draft.events.map(({ type, age, amount, frequency, duration }) => [type, age, amount, frequency, duration]), [
    ["expense", 35, 2000, "monthly", 24], ["income", context.retirementAge + 2, 450, "once", 1],
  ]);
  assert.deepEqual(ruleEventDraft("Next year, pay $100.", context).missing, ["currency"]);
  assert.deepEqual(ruleEventDraft("Next year, pay 100 monthly.", context).missing, ["duration"]);
});

test("model adapter uses constrained JSON and checks the same draft contract before returning", async () => {
  const context = eventContext(state);
  const expected = ruleEventDraft("明年支付2万元。", context);
  const options = { baseUrl: "http://localhost/v1/", model: "model-id",
    async request(url, { body }) {
      assert.equal(url, "http://localhost/v1/chat/completions");
      const message = JSON.parse(body);
      assert.equal(message.response_format.json_schema.strict, true);
      assert.deepEqual(JSON.parse(message.messages.at(-1).content), { context, input: "明年支付2万元。" });
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(expected) } }] });
    },
  };
  const good = await modelEventDraft("明年支付2万元。", context, options);
  assert.deepEqual(good.draft, expected);
  const bad = await modelEventDraft("明年支付2万元。", context, { ...options, request: async () =>
    Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"events":[],"missing":[]}' } }] }) });
  assert.equal(bad.draft, null);
  assert.match(bad.error, /Invalid event draft/);
});
