#!/usr/bin/env node
/**
 * Offline verifier for Table 4 and the committable-error preview audit (Section 4.5 & Appendix A).
 * Reads the archived evaluation JSON files without making live LLM API calls.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const load = async (name) => JSON.parse(await readFile(new URL(name, import.meta.url), "utf8"));

const qwenCn = await load("event-results.json");
const lunaCn = await load("event-results-gpt56-luna.json");
const lunaBi = await load("event-results-bilingual-gpt56-luna.json");
const solCn = await load("event-results-gpt62-sol.json");
const solBi = await load("event-results-bilingual-gpt62-sol.json");

function tally(reports, method) {
  const rows = reports.flatMap((r) =>
    r.cases.map((c) => {
      const entry = method === "hybrid"
        ? (c.hybrid ?? (c.llm.draft !== null ? c.llm : c.rule))
        : c[method];
      return { id: c.id, expected: c.expected, expLedger: c.ledger, ...entry };
    })
  );
  const valid = rows.filter((r) => r.draft !== null).length;
  const exact = rows.filter((r) => r.score.exact).length;
  const gated = rows.filter((r) => r.draft !== null && !r.score.exact && r.draft.missing.length > 0).length;
  const commit = rows.filter((r) => r.draft !== null && !r.score.exact && r.draft.missing.length === 0);
  // Preview changes displayed shortfall or required capital relative to baseline (initial balance 10,000, no events => gap=null, required=0)
  const previewShifted = commit.filter((r) => r.ledger && (r.ledger.firstGap !== null || (r.ledger.requiredCapital ?? 0) > 0.005));
  return { total: rows.length, valid, exact, gated, commitCount: commit.length, commitIds: commit.map((r) => r.id), previewShiftedIds: previewShifted.map((r) => r.id) };
}

const rows = [
  ["Rule parser", tally([lunaCn, lunaBi], "rule"), tally([lunaCn], "rule").exact, tally([lunaBi], "rule").exact],
  ["Qwen2.5-1.5B (edge)", tally([qwenCn], "llm"), tally([qwenCn], "llm").exact, null],
  ["gpt-5.6-luna (cloud)", tally([lunaCn, lunaBi], "llm"), tally([lunaCn], "llm").exact, tally([lunaBi], "llm").exact],
  ["Hybrid (5.6-luna+Rule)", tally([lunaCn, lunaBi], "hybrid"), tally([lunaCn], "hybrid").exact, tally([lunaBi], "hybrid").exact],
  ["gpt-6.2-sol (cloud)", tally([solCn, solBi], "llm"), tally([solCn], "llm").exact, tally([solBi], "llm").exact],
];

console.log("Table 4 Verification (32 bilingual prompts: 16 Canon. CN + 16 Bi. stress):");
for (const [name, s, cn, bi] of rows) {
  const biStr = bi === null ? " —" : String(bi).padStart(2);
  console.log(
    `  ${name.padEnd(23)} Valid=${String(s.valid).padStart(2)}/${s.total}  CN=${String(cn).padStart(2)}  Bi=${biStr}  ` +
    `Exact=${String(s.exact).padStart(2)}/${s.total} (${((100 * s.exact) / s.total).toFixed(1)}%)  ` +
    `Gated=${s.gated}  Commit=${s.commitCount} [${s.commitIds.join(",")}]  PreviewShift=${s.previewShiftedIds.length}/${s.commitCount} [${s.previewShiftedIds.join(",")}]`
  );
}

// Strict assertions matching Table 4 & Section 4.5
assert.deepEqual([rows[0][1].valid, rows[0][1].exact, rows[0][1].gated, rows[0][1].commitCount], [32, 19, 9, 4]);
assert.equal(rows[0][1].previewShiftedIds.length, 3); // A04, M03, E02 shift preview; E04 does not
assert.deepEqual([rows[1][1].valid, rows[1][1].exact, rows[1][1].gated, rows[1][1].commitCount], [12, 1, 8, 3]);
assert.equal(rows[1][1].previewShiftedIds.length, 1); // R01 shifts preview; A02, R03 do not
assert.deepEqual([rows[2][1].valid, rows[2][1].exact, rows[2][1].gated, rows[2][1].commitCount], [26, 23, 1, 2]);
assert.deepEqual([rows[3][1].valid, rows[3][1].exact, rows[3][1].gated, rows[3][1].commitCount], [32, 28, 2, 2]);
assert.equal(rows[3][1].previewShiftedIds.length, 2); // Q02, E08 shift preview
assert.deepEqual([rows[4][1].valid, rows[4][1].exact, rows[4][1].gated, rows[4][1].commitCount], [32, 32, 0, 0]);
console.log("ALL TABLE 4 COUNTS AND PREVIEW AUDITS VERIFIED.");
