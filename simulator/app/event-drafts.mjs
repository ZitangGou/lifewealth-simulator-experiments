import { requiredCapital } from "./finance.mjs";
import { simulate } from "./sandbox.mjs";

const types = ["expense", "income"];
const currencies = ["CNY", "USD"];
const frequencies = ["once", "annual", "monthly"];
const missingFields = ["amount", "age", "retirementAge", "direction", "duration", "currency", "timing"];
const eventFields = {
  name: { type: "string" }, type: { enum: types }, amount: { type: "number" }, currency: { enum: currencies },
  age: { type: "integer" }, frequency: { enum: frequencies }, duration: { type: "integer" },
};

export const eventDraftSchema = {
  type: "object", required: ["events", "missing"], additionalProperties: false,
  properties: {
    events: { type: "array", items: {
      type: "object", required: Object.keys(eventFields), additionalProperties: false, properties: eventFields,
    } },
    missing: { type: "array", items: { enum: missingFields } },
  },
};

export function eventContext(state) {
  const { opening, route } = state;
  const retirements = new Set(route.goals.filter(({ kind }) => kind === "retire").map(({ age }) => age));
  return { currency: opening.currency ?? "CNY", currentAge: route.age, endAge: opening.end,
    retirementAge: retirements.size === 1 ? [...retirements][0] : null };
}

export function validateEventContext(context) {
  if (!currencies.includes(context?.currency) || !Number.isInteger(context.currentAge)
    || !Number.isInteger(context.endAge) || context.currentAge < 18 || context.endAge > 110
    || context.currentAge > context.endAge + 1
    || !(context.retirementAge === null || (Number.isInteger(context.retirementAge)
      && context.retirementAge >= 18 && context.retirementAge <= context.endAge))) {
    throw new RangeError("Invalid event draft context");
  }
}

function hasOnlyKeys(value, keys) {
  return value && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function validateEventDraft(draft, context) {
  validateEventContext(context);
  if (!hasOnlyKeys(draft, ["events", "missing"]) || !Array.isArray(draft.events) || !Array.isArray(draft.missing)
    || draft.events.length > 16 || (!draft.events.length && !draft.missing.length)
    || draft.missing.some((field) => !missingFields.includes(field))) {
    throw new RangeError("Invalid event draft shape");
  }
  for (const event of draft.events) {
    if (!hasOnlyKeys(event, Object.keys(eventFields)) || typeof event.name !== "string" || event.name.length > 80
      || !types.includes(event.type) || !frequencies.includes(event.frequency) || event.currency !== context.currency
      || !Number.isFinite(event.amount) || event.amount < 0.01 || event.amount > 1e9
      || Math.abs(event.amount - Math.round(event.amount * 100) / 100) > 1e-9
      || !Number.isInteger(event.age) || event.age < context.currentAge || event.age > context.endAge
      || !Number.isInteger(event.duration) || event.duration < 1
      || event.duration > { once: 1, annual: 100, monthly: 1200 }[event.frequency]) {
      throw new RangeError("Invalid amount, currency, age or recurrence in event draft");
    }
  }
  return { events: draft.events.map((event) => ({ ...event })), missing: [...new Set(draft.missing)] };
}

function applyDraft(state, draft) {
  let id = Math.max(0, ...state.route.actions.map((action) => action.id));
  const actions = [];
  for (const { name, type, amount, age, frequency, duration } of draft.events) {
    if (frequency !== "monthly") {
      actions.push({ id: ++id, name, type, amount, age, years: duration });
      continue;
    }
    const years = Math.floor(duration / 12);
    const remaining = duration % 12;
    const cents = Math.round(amount * 100);
    if (years) actions.push({ id: ++id, name, type, amount: cents * 12 / 100, age, years });
    if (remaining && age + years <= state.opening.end) {
      actions.push({ id: ++id, name, type, amount: cents * remaining / 100, age: age + years, years: 1 });
    }
  }
  const route = { ...state.route, actions: [...state.route.actions, ...actions] };
  return { ...state, route };
}

function outcome(state) {
  const { opening, route, seed } = state;
  const rows = simulate(opening, route, seed, opening.end, true, state);
  const firstGap = rows.find(({ gap }) => gap > 0.005);
  return { firstGap: firstGap ? { age: firstGap.age, amount: firstGap.gap } : null,
    required: requiredCapital(rows, rows.map(({ factor }) => factor), 0) };
}

export function previewEventDraft(state, candidate) {
  const draft = validateEventDraft(candidate, eventContext(state));
  const canConfirm = draft.missing.length === 0;
  return { base: state, draft, canConfirm,
    impact: canConfirm ? { before: outcome(state), after: outcome(applyDraft(state, draft)) } : null };
}

export function confirmEventDraft(state, preview) {
  if (state !== preview.base) throw new RangeError("The route changed. Preview the draft again.");
  const draft = validateEventDraft(preview.draft, eventContext(state));
  if (draft.missing.length) throw new RangeError("Resolve all missing fields before confirming");
  return applyDraft(state, draft);
}

const numeral = "[0-9.一二两三四五六七八九十百千万零〇]+";
const digits = "零一二三四五六七八九";

function numeric(raw) {
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const units = { 十: 10, 百: 100, 千: 1_000 };
  let subtotal = 0;
  let digit = 0;
  for (const char of raw.replaceAll("两", "二").replaceAll("〇", "零")) {
    if (digits.includes(char)) digit = digit * 10 + digits.indexOf(char);
    else if (Object.hasOwn(units, char)) {
      subtotal += (digit || 1) * units[char];
      digit = 0;
    } else return NaN;
  }
  return subtotal + digit;
}

function amountFrom(text) {
  const pattern = new RegExp(`(${numeral.replace("万", "")})(万)?(?:美元|美金|元|块)|(${numeral.replace("万", "")})(万|千)|([$¥])(${numeral})`);
  const match = text.match(pattern);
  if (!match) return NaN;
  const [, explicit, scale, implicit, unit, , prefixed] = match;
  return numeric(explicit ?? implicit ?? prefixed) * ({ 万: 10_000, 千: 1_000 }[scale ?? unit] ?? 1);
}

function ageFrom(text, { currentAge, retirementAge }) {
  const afterRetiring = text.match(new RegExp(`退休(?:后)?第(${numeral})年`));
  if (afterRetiring) return retirementAge === null ? null : retirementAge + numeric(afterRetiring[1]) - 1;
  const absolute = text.match(new RegExp(`(${numeral})岁`));
  if (absolute) return numeric(absolute[1]);
  const relative = text.match(new RegExp(`(${numeral})年后`));
  if (relative) return currentAge + numeric(relative[1]);
  if (/今年|现在|本年/.test(text)) return currentAge;
  if (/明年/.test(text)) return currentAge + 1;
  if (/后年/.test(text)) return currentAge + 2;
  return NaN;
}

function englishEventDraft(input, context) {
  const missing = new Set();
  const events = [];
  const parts = input.replace(/(?<=\d),(?=\d{3}\b)/g, "").split(/;|[.!?](?=\s|$)|\band then\b/i);
  for (const part of parts.map((part) => part.trim()).filter(Boolean)) {
    const issues = [];
    const type = /\b(?:spend less|save|receive|earn|income|refund|reimburse)\b/i.test(part) ? "income"
      : /\b(?:pay|spend|cost|expense|lose|withdraw)\b/i.test(part) ? "expense" : null;
    const amountMatch = part.match(/(?:USD|CNY|RMB|\$|[¥￥])\s*(\d+(?:\.\d+)?)/i)
      ?? part.match(/(\d+(?:\.\d+)?)\s*(?:dollars?|yuan)\b/i)
      ?? part.match(/\b(?:pay|spend(?: less)?|save|receive|earn|lose|cost|withdraw)\s+(\d+(?:\.\d+)?)/i);
    const amount = Number(amountMatch?.[1]);
    const absolute = part.match(/\bage\s+(\d+)\b/i);
    const retirement = part.match(/\b(\d+)(?:st|nd|rd|th)\s+year\s+(?:of|in)\s+retirement\b/i);
    const relative = part.match(/\bin\s+(\d+)\s+years?\b/i);
    const age = absolute ? Number(absolute[1]) : retirement ? context.retirementAge === null ? null : context.retirementAge + Number(retirement[1]) - 1
      : relative ? context.currentAge + Number(relative[1]) : /\bnext year\b/i.test(part) ? context.currentAge + 1
        : /\bthis year\b/i.test(part) ? context.currentAge : NaN;
    const frequency = /\b(?:per month|every month|monthly)\b/i.test(part) ? "monthly"
      : /\b(?:per year|every year|annually|yearly)\b/i.test(part) ? "annual" : "once";
    const period = part.match(/\bfor\s+(\d+)\s+(months?|years?)\b/i);
    const duration = frequency === "once" ? 1 : period && (frequency === "monthly" || /^year/i.test(period[2]))
      ? Number(period[1]) * (frequency === "monthly" && /^year/i.test(period[2]) ? 12 : 1) : NaN;
    if (!type) issues.push("direction");
    if (!(amount >= 0.01 && amount <= 1e9)) issues.push("amount");
    if (age === null) issues.push("retirementAge");
    else if (!(age >= context.currentAge && age <= context.endAge)) issues.push("age");
    if (!(duration >= 1 && duration <= { once: 1, annual: 100, monthly: 1200 }[frequency])) issues.push("duration");
    if ((context.currency === "USD" && /\b(?:CNY|RMB|yuan)\b|[¥￥]/i.test(part))
      || (context.currency === "CNY" && /\b(?:USD|dollars?)\b|\$/i.test(part))) issues.push("currency");
    if (/\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d+\b/i.test(part)) issues.push("timing");
    issues.forEach((issue) => missing.add(issue));
    if (!issues.length) events.push({ name: part.slice(0, 80), type, amount: Math.round(amount * 100) / 100,
      currency: context.currency, age, frequency, duration });
  }
  if (!events.length && !missing.size) missing.add("amount");
  return validateEventDraft({ events, missing: [...missing] }, context);
}

export function ruleEventDraft(input, context) {
  validateEventContext(context);
  if (typeof input !== "string" || input.length > 1000) throw new RangeError("Invalid event instruction");
  if (!/\p{Script=Han}/u.test(input)) return englishEventDraft(input, context);
  const events = [];
  const missing = new Set();
  const parts = input.normalize("NFKC").replace(/\d{1,3}(?:,\d{3})+/g, (value) => value.replaceAll(",", ""))
    .replace(/,\s*(?=持续|连续)/g, "")
    .split(/[,。;!！]|另外|然后|同时|并且|以及/).map((part) => part.trim()).filter(Boolean);
  for (const part of parts) {
    const issues = [];
    const type = /少赚|少拿|少收|减少.{0,4}收入|减薪|支出|花|支付|学费|赔付/.test(part) ? "expense"
      : /收入|收到|赚|补贴|奖金|报销|节省|省下/.test(part) ? "income" : null;
    const amount = amountFrom(part);
    const age = ageFrom(part, context);
    const frequency = /每月|按月/.test(part) ? "monthly" : /每年|按年/.test(part) ? "annual" : "once";
    const years = part.match(new RegExp(`(?:持续|连续)(${numeral})年`));
    const months = part.match(new RegExp(`(?:持续|连续)(${numeral})个?月`));
    const duration = frequency === "once" ? 1 : frequency === "annual" ? numeric(years?.[1] ?? "")
      : months ? numeric(months[1]) : /半年/.test(part) ? 6 : numeric(years?.[1] ?? "") * 12;
    if (!type) issues.push("direction");
    if (!(amount >= 0.01 && amount <= 1e9)) issues.push("amount");
    if (age === null) issues.push("retirementAge");
    else if (!Number.isInteger(age) || age < context.currentAge || age > context.endAge) issues.push("age");
    if (duration < 1 || duration > { once: 1, annual: 100, monthly: 1200 }[frequency]) issues.push("duration");
    if ((context.currency === "CNY" && /美元|美金|\$/.test(part))
      || (context.currency === "USD" && /人民币|[¥￥]/.test(part))) issues.push("currency");
    if (/\d{1,2}月\d{0,2}日|年中|下半年/.test(part)) issues.push("timing");
    issues.forEach((issue) => missing.add(issue));
    if (!issues.length) events.push({ name: part.slice(0, 80), type, amount: Math.round(amount * 100) / 100,
      currency: context.currency, age, frequency, duration });
  }
  if (!parts.length) missing.add("amount");
  return validateEventDraft({ events, missing: [...missing] }, context);
}
