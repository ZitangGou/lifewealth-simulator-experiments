import { eventDraftSchema, ruleEventDraft, validateEventContext, validateEventDraft } from "../app/event-drafts.mjs";

export const modelSettings = { temperature: 0, seed: 42, max_tokens: 512 };

export const eventPrompt = `你是财务账本的事件录入助手。只生成符合 JSON Schema 的草稿。
每个事件含 name（简短中文）、type、amount、currency、age、frequency、duration。
type 是对可动用余额的影响：支出增加或收入减少用 expense，收入增加或支出减少用 income。金额总为正，按每次支付或到账的基础货币单位填数，万元乘 10000、千元乘 1000。未指明货币就用 context.currency，明确指定另一货币就列 currency 到 missing，别换汇。
age 必须是实际开始年龄。未特别声明时，今年是 currentAge，明年加 1，后年加 2，N 年后加 N。退休当年是退休第一年。第 N 年用 retirementAge 加 N 减 1。退休满 N 周年用 retirementAge 加 N。
明确一次或只说某年花/收一笔时，frequency=once 且 duration=1。每年用 annual，duration 为年数。每月用 monthly，duration 为月数（半年 6，两年 24）。月付从指定年龄的年度第一月开始；用户指定年内不同开始时间时列 timing 到 missing。
多笔独立收支要拆开。信息不足时只返回完整的事件，其余字段放入 missing 数组，值为 amount、age、retirementAge、direction、duration、currency 或 timing。缺退休目标年龄用 retirementAge，开始年龄超出未结算的规划范围用 age。持续支付但持续期未知用 duration。不猜金额、年龄或持续期。
用户提供明确数字时直接用。只需要返回 events 和 missing，不做理财解释。
示例：currentAge=26，输入“明年起连续两年每月多花800元”，对应 expense、800、age 27、monthly、24。输入“今年一次性少花七千元”对应 income、7000、age 26、once、1。`;

const englishPrompt = `Extract cash flows from the user's text. Return only the schema with events and missing. Use English names.
Cash leaving the user is expense (pay, spend, lower pay). Cash received or saved is income (receive, earn, spend less). Use a positive amount per payment, in the user's stated currency. Without an explicit currency, use context.currency. Never convert currencies; if it differs, list currency in missing.
Set age to the stated age or use context.currentAge for relative dates. Retirement year N means context.retirementAge + N - 1. Ask for retirementAge if needed. Use once with duration 1 for a single payment, annual with duration in years, and monthly with duration in months. If an instruction specifies a date within a year, list timing in missing. List missing or invalid amount, age, retirementAge, direction, duration, currency, or timing. Include only fully specified events.
Examples with context.currency=CNY: “At age 35, pay 1200 yuan once” means expense, amount 1200, CNY, age 35, once, duration 1. “At age 40, receive 5000 yuan” means income, amount 5000, CNY, age 40, once, duration 1.`;

export async function modelEventDraft(input, context, { baseUrl, model, apiKey, request = fetch }) {
  validateEventContext(context);
  if (typeof input !== "string" || !input.trim() || input.length > 1000 || !model || typeof baseUrl !== "string") {
    throw new RangeError("An event instruction (1–1000 characters) and a model are required");
  }
  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
  const response = await request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.timeout(180_000),
    body: JSON.stringify({
      model, ...modelSettings,
      messages: [{ role: "system", content: /\p{Script=Han}/u.test(input) ? eventPrompt : englishPrompt },
      { role: "user", content: JSON.stringify({ context, input }) }],
      response_format: { type: "json_schema", json_schema: { name: "lifewealth_event_draft", strict: true, schema: eventDraftSchema } },
    }),
  });
  if (!response.ok) throw new Error(`Event model returned HTTP ${response.status}`);
  const result = await response.json();
  const choice = result.choices?.[0];
  const raw = choice?.message?.content ?? null;
  const metadata = { model: result.model ?? model, systemFingerprint: result.system_fingerprint ?? null, raw };
  try {
    if (typeof raw !== "string" || choice.finish_reason !== "stop") throw new Error("Incomplete model output");
    return { ...metadata, draft: validateEventDraft(JSON.parse(raw), context), error: null };
  } catch (error) {
    return { ...metadata, draft: null, error: error.message };
  }
}

export async function hybridEventDraft(input, context, options) {
  const result = await modelEventDraft(input, context, options);
  if (result.draft) return { ...result, fallbackUsed: false, source: "llm" };
  return { ...result, draft: ruleEventDraft(input, context), fallbackUsed: true, source: "rule" };
}
