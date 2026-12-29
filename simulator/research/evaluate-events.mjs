import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { previewEventDraft, ruleEventDraft, validateEventDraft } from "../app/event-drafts.mjs";
import { newSandbox, openingDefaults } from "../app/sandbox.mjs";
import { eventPrompt, modelEventDraft, modelSettings } from "./event-model.mjs";

const casesArg = process.argv.includes("--cases")
  ? process.argv[process.argv.indexOf("--cases") + 1]
  : "event-cases.json";
const outArg = process.argv.includes("--output")
  ? process.argv[process.argv.indexOf("--output") + 1]
  : (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : null);
const source = await readFile(new URL(casesArg, import.meta.url), "utf8");
const { context: defaults, cases } = JSON.parse(source);
const model = process.env.LIFEWEALTH_MODEL ?? "Qwen2.5-1.5B-Instruct-Q4_K_M";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const modelOptions = { baseUrl: process.env.LIFEWEALTH_MODEL_URL ?? "http://127.0.0.1:18765/v1",
  apiKey: process.env.LIFEWEALTH_MODEL_KEY, model };
const fields = ["type", "amount", "currency", "age", "frequency", "duration"];

function score(expected, observed) {
  if (!observed) return { exact: false, missingExact: false, fieldErrors: null, eventCountError: null };
  // Match complete tuples first. For the remainder, compare pairs with maximum field agreement.
  const expectedEvents = [...expected.events];
  const observedEvents = [...observed.events];
  const fieldErrors = Object.fromEntries(fields.map((key) => [key, 0]));
  const difference = (a, b) => fields.filter((key) => a[key] !== b[key]);
  while (expectedEvents.length && observedEvents.length) {
    let best;
    for (const [i, target] of expectedEvents.entries()) {
      for (const [j, actual] of observedEvents.entries()) {
        const wrong = difference(target, actual);
        if (!best || wrong.length < best.wrong.length) best = { i, j, wrong };
      }
    }
    expectedEvents.splice(best.i, 1);
    observedEvents.splice(best.j, 1);
    for (const key of best.wrong) fieldErrors[key]++;
  }
  const eventCountError = expectedEvents.length + observedEvents.length;
  const missingExact = [...expected.missing].sort().join() === [...observed.missing].sort().join();
  return { exact: missingExact && !eventCountError && Object.values(fieldErrors).every((count) => count === 0),
    missingExact, fieldErrors, eventCountError };
}

function ledgerImpact(context, draft) {
  if (!draft || draft.missing.length) return null;
  const state = newSandbox({ ...openingDefaults, currency: context.currency, age: context.currentAge, end: context.endAge,
    assets: 10_000, salary: 0, living: 0, rent: 0, pension: 0, stock: 0, bond: 0 }, 42, { externalEvents: [] });
  return previewEventDraft(state, draft).impact.after;
}

const report = { model, modelSettings, promptSha256: sha256(eventPrompt), casesSha256: sha256(source), cases: [] };
for (const { id, group, input, context: overrides, events, missing } of cases) {
  const context = { ...defaults, ...overrides };
  const expected = validateEventDraft({ events: events.map((event) => ({ name: "", ...event })), missing }, context);
  const result = await modelEventDraft(input, context, modelOptions);
  const rule = ruleEventDraft(input, context);
  const hybridDraft = result.draft ?? rule;
  report.cases.push({ id, group, input, context, expected, ledger: ledgerImpact(context, expected),
    rule: { draft: rule, score: score(expected, rule), ledger: ledgerImpact(context, rule) },
    llm: { ...result, score: score(expected, result.draft), ledger: ledgerImpact(context, result.draft) },
    hybrid: { draft: hybridDraft, fallbackUsed: result.draft === null, score: score(expected, hybridDraft),
      ledger: ledgerImpact(context, hybridDraft) } });
  console.error(`${id} rule=${report.cases.at(-1).rule.score.exact} llm=${report.cases.at(-1).llm.score.exact} hybrid=${report.cases.at(-1).hybrid.score.exact}`);
}

report.summary = Object.fromEntries(["rule", "llm", "hybrid"].map((method) => {
  const results = report.cases.map((entry) => ({ expected: entry.expected, ...entry[method] }));
  const tallies = (field) => results.reduce((sum, entry) => sum + (entry.score.fieldErrors?.[field] ?? 0), 0);
  return [method, {
    exact: results.filter(({ score }) => score.exact).length,
    correctClarifications: results.filter(({ expected, score }) => expected.missing.length && score.missingExact).length,
    falseClarifications: results.filter(({ expected, draft }) => !expected.missing.length && draft?.missing.length).length,
    gatedErrors: results.filter(({ draft, score }) => draft !== null && !score.exact && draft.missing.length > 0).length,
    committableErrors: results.filter(({ draft, score }) => draft !== null && !score.exact && draft.missing.length === 0).length,
    invalid: results.filter(({ draft }) => draft === null).length,
    unmatchedEvents: results.reduce((sum, { score }) => sum + (score.eventCountError ?? 0), 0),
    fieldErrors: Object.fromEntries(fields.map((field) => [field, tallies(field)])),
  }];
}));
const output = `${JSON.stringify(report, null, 2)}\n`;
if (outArg) await writeFile(outArg, output);
console.log(JSON.stringify(report.summary, null, 2));
