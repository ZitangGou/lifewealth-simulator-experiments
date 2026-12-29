import { annualPayment, requiredCapital } from "./finance.mjs";
import { actionEndAge, activeLifeEffects, lifeEffectEnd, lifeEventEffects, lifeEventFromTemplate,
  validEventProfile, validLifeEvent } from "./life-events.mjs";
import { isUsdPath, portfolioFactor, realMarketYear } from "./market.mjs";
import { compareRetirementPath, summarizeRetirement } from "./retirement.mjs";

export const openingDefaults = {
  age: 30, end: 79, assets: 500_000, salary: 240_000, living: 100_000,
  rent: 40_000, pensionAge: 60, pension: 120_000, stock: 0.4, bond: 0.3,
};

export const actionTypes = ["life", "buy", "sell", "budget", "work", "allocation", "retire", "expense", "income"];
export const goalTypes = ["cash", "home", "retire"];
const seedDefault = 1842;

export function newSandbox(opening = openingDefaults, seed = seedDefault, { marketPath, externalEvents } = {}) {
  validateScenario(opening, marketPath, externalEvents);
  if (marketPath?.method === "paired-constant") throw new RangeError("Paired constant is a retrospective comparison");
  return {
    version: 1, opening: { ...opening }, seed, serial: 1,
    ...(marketPath === undefined ? {} : { marketPath: structuredClone(marketPath) }),
    ...(externalEvents === undefined ? {} : { externalEvents: structuredClone(externalEvents) }),
    route: {
      id: 1, title: "我的路线", age: opening.age, revealed: opening.age - 1, actions: [],
      goals: [
        { id: 1, kind: "cash", name: "攒一笔备用金", age: Math.min(opening.age + 5, opening.end), amount: 800_000 },
        { id: 2, kind: "retire", name: "按自己的节奏退休", age: Math.min(Math.max(50, opening.age + 7), opening.end) },
      ],
    },
    branches: [],
  };
}

function roll(seed, age, stream) {
  let value = seed ^ Math.imul(age + 7, 0x9e3779b9) ^ Math.imul(stream + 31, 0x85ebca6b);
  value = Math.imul(value ^ value >>> 16, 0x45d9f3b);
  value = Math.imul(value ^ value >>> 16, 0x45d9f3b);
  return ((value ^ value >>> 16) >>> 0) / 4_294_967_296;
}

export function marketYear(seed, age) {
  const cycle = roll(seed, Math.floor(age / 4), 0) - 0.5;
  const change = roll(seed, age, 1) - 0.5;
  return {
    cash: 0,
    stock: 0.06 + 0.19 * cycle + 0.24 * change - (roll(seed, age, 2) < 0.07 ? 0.22 : 0),
    bond: 0.02 + 0.06 * cycle + 0.09 * (roll(seed, age, 3) - 0.5),
  };
}

function lifeEventTrigger(seed, age, openingAge) {
  const value = roll(seed, age, 4);
  const event = (kind, name, effect) => ({ eventId: `generated:${seed}:${age}`, source: "generated", age, kind, name, effect });
  const fixed = (kind, name, amount) => event(kind, name, { basis: "fixed", amount });
  if (seed === seedDefault && age === openingAge + 3) {
    return fixed("family-bill", "家里临时需要一笔钱", -45_000);
  }
  if (seed === seedDefault && age === 38) {
    return event("work-interruption", "工作停了半年", { basis: "wages", rate: 0.5 });
  }
  if (age <= openingAge + 1 || value >= 0.15) return null;
  if (value < 0.035) return fixed("medical-bill", "医疗开支", -30_000);
  if (value < 0.07) return fixed("family-care", "一笔家庭照护支出", -55_000);
  if (value < 0.10) return fixed("windfall", "收到一笔额外收入", 28_000);
  return event("income-or-living-shock", "收入或生活开支变化", {
    basis: "wages", rate: 0.25, name: "少了几个月的工资",
    fallback: { name: "住房与生活开支增加", amount: -20_000 },
  });
}

function realizeLifeEvent(trigger, wages) {
  if (!trigger) return null;
  const { effect, ...identity } = trigger;
  if (effect.basis === "fixed") return { ...identity, effect, change: effect.amount };
  if (wages > 0) return { ...identity, name: effect.name ?? identity.name, change: -wages * effect.rate,
    effect: { basis: "wages", wages, rate: effect.rate } };
  if (!effect.fallback) return null;
  return { ...identity, name: effect.fallback.name, change: effect.fallback.amount,
    effect: { basis: "fixed", amount: effect.fallback.amount } };
}

function amounts(total, stock, bond) {
  return { cash: total * (1 - stock - bond), stock: total * stock, bond: total * bond };
}

function total(positions) {
  return positions.cash + positions.stock + positions.bond;
}

export function isCashEvent(event, minAge, endAge) {
  return event && (event.type === "income" || event.type === "expense")
    && Number.isInteger(event.age) && event.age >= minAge && event.age <= endAge
    && Number.isFinite(event.amount) && event.amount >= 0
    && Number.isInteger(event.years ?? 1) && (event.years ?? 1) > 0;
}

function validateScenario(opening, path, events) {
  const currency = opening.currency ?? "CNY";
  if (currency === "USD" ? !isUsdPath(path, opening.end - opening.age + 1) : currency !== "CNY" || path !== undefined) {
    throw new RangeError("Market path, planning horizon and opening currency must agree");
  }
  if (events !== undefined && (!Array.isArray(events) || !events.every((event) =>
    isCashEvent(event, opening.age, opening.end) || validLifeEvent(event, opening.age, opening.end)))) {
    throw new RangeError("Invalid shared cash flow event");
  }
  if (opening.expandedEvents !== undefined && typeof opening.expandedEvents !== "boolean") {
    throw new RangeError("Invalid automatic event setting");
  }
  if (opening.eventProfile !== undefined && !validEventProfile(opening.eventProfile)) {
    throw new RangeError("Invalid event profile");
  }
}

const activeIn = (event, age) => age >= event.age && age < event.age + (event.years ?? 1);
const isEvent = ({ type }) => type === "expense" || type === "income";

const expandedKinds = { "family-bill": "family-illness", "family-care": "family-illness", "medical-bill": "own-illness" };

function eventSchedule(opening, route, seed, end, marketPath, externalEvents) {
  const generated = new Map();
  const compound = [];
  if (externalEvents === undefined && !marketPath && !opening.eventProfile) {
    for (let age = opening.age; age <= end; age++) {
      const trigger = lifeEventTrigger(seed, age, opening.age);
      if (!trigger) continue;
      const kind = opening.expandedEvents ? expandedKinds[trigger.kind] : undefined;
      if (kind) compound.push({ event: lifeEventFromTemplate(kind, age), source: "generated", eventId: trigger.eventId });
      else generated.set(age, trigger);
    }
  }
  (externalEvents ?? []).forEach((event, index) => {
    if (event.type === "life") compound.push({ event, source: "external", eventId: `external:${index + 1}` });
  });
  for (const event of route.actions) {
    if (event.type === "life") compound.push({ event, source: "route", eventId: `route:${event.id}` });
  }
  return { generated, compound };
}

function contextualEvents(profile, age, wages, seed, compound) {
  const ageBand = age < 45 ? "45 岁以下" : age < 65 ? "45–64 岁" : "65 岁及以上";
  const rules = [
    ["own-illness", 10, age < 45 ? 0.02 : age < 65 ? 0.04 : 0.07, ageBand],
    ["family-illness", 11, profile.care === "possible" ? 0.04 : 0, "有家庭照护情景"],
    ["job-loss", 12, wages > 0 ? (profile.work === "variable" ? 0.08 : 0.03) : 0,
      profile.work === "variable" ? "工作收入较不稳定" : "工作收入较稳定"],
  ];
  return rules.flatMap(([kind, stream, probability, reason]) => {
    if (roll(seed, age, stream) >= probability || compound.some(({ event }) =>
      event.kind === kind && event.age <= age && age < actionEndAge(event))) return [];
    return [{ event: lifeEventFromTemplate(kind, age), source: "generated", eventId: `context:${seed}:${age}:${kind}`,
      context: { reason, probability } }];
  });
}

function compoundFlows(entries, events, age, wages, surprise) {
  let remainingWages = wages + (surprise?.effect.basis === "wages" ? surprise.change : 0);
  const flows = [];
  const triggers = [];
  for (const { event, source, eventId, context } of entries) {
    const identity = { eventId, source, age: event.age, kind: event.kind, name: event.name };
    if (event.age === age) triggers.push({ ...identity, effect: { basis: "compound", effects: lifeEventEffects(event) },
      ...(context ? { context } : {}) });
    for (const effect of activeLifeEffects(event, age, events)) {
      const { type, amount } = effect;
      let change = type === "expense" ? -amount : amount;
      if (type === "wage-loss") {
        change = -Math.min(Math.max(0, remainingWages), Math.round(wages * amount * 100) / 100);
        remainingWages += change;
      }
      if (change) flows.push({ ...identity, type, name: `${event.name} · ${effect.name}`, change });
    }
  }
  return { flows, triggers };
}

function pairedMarket(opening, route, years) {
  let { stock, bond } = opening;
  let sum = 0;
  for (const [index, year] of years.entries()) {
    for (const action of route.actions) {
      if (action.type === "allocation" && action.age === opening.age + index) ({ stock, bond } = action);
    }
    sum += Math.log(portfolioFactor(realMarketYear(year), stock, bond));
  }
  const change = Math.expm1(sum / years.length);
  return { cash: change, stock: change, bond: change };
}

export function simulate(opening, route, seed, through = opening.end, allYears = false,
  { marketPath, externalEvents } = {}) {
  validateScenario(opening, marketPath, externalEvents);
  let { salary, living, rent, stock, bond } = opening;
  let balances = amounts(opening.assets, stock, bond);
  let home = null;
  let retired = false;
  let projected = false;
  const rows = [];
  const end = Math.min(through, opening.end);
  const { generated, compound } = eventSchedule(opening, route, seed, end, marketPath, externalEvents);
  const lifeEvents = compound.map(({ event }) => event);
  const profile = !marketPath && externalEvents === undefined && opening.eventProfile?.random ? opening.eventProfile : null;
  const constantMarket = marketPath?.method === "paired-constant" ? pairedMarket(opening, route, marketPath.years) : null;
  for (let age = opening.age; age <= end; age++) {
    const changes = route.actions.filter((action) => isEvent(action) || action.type === "life"
      ? age >= action.age && age < actionEndAge(action, lifeEvents) : action.age === age);
    const starting = total(balances);
    let housingTransaction = 0;
    const skipped = [];
    for (const action of changes) {
      switch (action.type) {
        case "work":
          salary = action.amount;
          retired = false;
          break;
        case "retire":
          retired = true;
          break;
        case "budget":
          living = action.living;
          rent = action.rent;
          break;
        case "allocation":
          stock = action.stock;
          bond = action.bond;
          break;
        case "buy":
          if (home) {
            skipped.push(action.id);
          } else {
            const debt = action.price - action.down;
            home = {
              price: action.price, debt, maintenance: action.maintenance, rate: action.rate,
              payment: annualPayment(debt, action.rate, action.term),
            };
            housingTransaction -= action.down;
          }
          break;
        case "sell":
          if (!home) {
            skipped.push(action.id);
          } else {
            housingTransaction += action.amount - home.debt;
            home = null;
          }
          break;
      }
    }

    const wages = retired ? 0 : salary;
    if (profile) compound.push(...contextualEvents(profile, age, wages, seed, compound));
    const pension = retired && age >= opening.pensionAge ? opening.pension : 0;
    const housingCost = home ? home.maintenance : rent;
    const grossDebt = home ? home.debt * (1 + home.rate) : 0;
    const installment = home ? Math.min(home.payment, grossDebt) : 0;
    const trigger = generated.get(age);
    const surprise = realizeLifeEvent(trigger, wages);
    const line = (event, source) => ({ ...event, source, change: event.type === "expense" ? -event.amount : event.amount });
    const manualFlows = changes.filter(isEvent).map((event) => line(event, "route"));
    const sharedFlows = externalEvents?.flatMap((event, index) => event.type !== "life" && activeIn(event, age)
      ? [{ ...line(event, "external"), eventId: `external:${index + 1}` }] : []) ?? [];
    const eventTriggers = sharedFlows.filter((event) => event.age === age).map(({ eventId, source, age, name, type, change }) =>
      ({ eventId, source, age, name, kind: type, effect: { basis: "fixed", amount: change } }));
    if (trigger) eventTriggers.push(trigger);
    const realized = compoundFlows(compound, lifeEvents, age, wages, surprise);
    eventTriggers.push(...realized.triggers);
    const eventFlows = [...manualFlows, ...sharedFlows, ...(surprise ? [surprise] : []), ...realized.flows];
    const extra = eventFlows.reduce((sum, flow) => flow.source === "route" ? sum + flow.change : sum, 0);
    const external = eventFlows.reduce((sum, flow) => flow.source === "route" ? sum : sum + flow.change, 0);
    const cashFlow = wages + pension - living - housingCost - installment
      + housingTransaction + extra + external;
    const available = starting + cashFlow;
    const market = constantMarket ?? (marketPath ? realMarketYear(marketPath.years[age - opening.age]) : marketYear(seed, age));
    const row = {
      age, starting, wages, pension, living, housingCost, installment, housingTransaction,
      extra, external, eventFlows, eventTriggers, surprise, changes, skipped, cashFlow, retired, gap: Math.max(0, -available),
      netExpense: -cashFlow, factor: portfolioFactor(market, stock, bond),
    };
    if (available < -0.005) {
      if (!allYears) {
        rows.push(row);
        break;
      }
      projected = true;
    }

    const weighted = amounts(Math.max(0, available), stock, bond);
    balances = {
      cash: weighted.cash * (1 + market.cash),
      stock: weighted.stock * (1 + market.stock),
      bond: weighted.bond * (1 + market.bond),
    };
    if (home) home.debt = grossDebt - installment;
    const liquid = total(balances);
    rows.push({
      ...row, projected, liquid, balances, market, investedGain: liquid - available,
      home: home?.price ?? 0, debt: home?.debt ?? 0,
      netWorth: liquid + (home?.price ?? 0) - (home?.debt ?? 0),
    });
  }
  return rows;
}

export function sandboxView(state) {
  const { opening, route, seed } = state;
  const rows = simulate(opening, route, seed, route.revealed, false, state)
    .filter((row) => row.age < route.age || row.liquid === undefined);
  const last = rows.at(-1);
  const gap = last && last.liquid === undefined ? last : null;
  const latest = gap ? rows.at(-2) : last;
  const balances = latest?.balances ?? amounts(opening.assets, opening.stock, opening.bond);
  return { rows, last, gap, latest, balances, liquid: total(balances), done: route.age > opening.end,
    pendingSettlement: route.pendingSettlement ?? null };
}

function nextSandboxRow(state, years, pauseOnTriggers) {
  const { route, opening } = state;
  if (route.age > opening.end || !Number.isInteger(years) || years < 1) return undefined;
  const rows = simulate(opening, route, state.seed, route.age + years - 1, false, state);
  const next = rows.find((row) => {
    if (row.age < route.age) return false;
    const eventStarted = pauseOnTriggers ? row.eventTriggers.length > 0
      : row.eventTriggers.some((event) => event.source !== "route" && (event.effect.basis === "compound" || event.source === "external"))
        || Boolean(row.surprise);
    return eventStarted || row.liquid === undefined || row.changes.some((action) => action.age === row.age);
  }) ?? rows.at(-1);
  return next?.age >= route.age ? next : undefined;
}

function updateSettlement(state, route, row, phase = null) {
  const pendingSettlement = phase ? { phase, age: row.age, eventIds: row.eventTriggers.map(({ eventId }) => eventId) } : undefined;
  return { ...state, route: { ...route,
    age: pendingSettlement || row.liquid === undefined ? row.age : row.age + 1,
    revealed: phase === "revealed" ? row.age - 1 : row.age,
    ...(pendingSettlement ? { pendingSettlement } : {}),
  } };
}

function legacyPendingPhase(route) {
  if (route.revealed === route.age) return "gap";
  return route.pendingEvent ? "revealed" : null;
}

export function revealSandbox(state, years = 1) {
  if (state.route.pendingSettlement) return state;
  const { pendingEvent, ...route } = state.route;
  const legacyPhase = legacyPendingPhase(state.route);
  const row = nextSandboxRow(state, legacyPhase ? 1 : years, true);
  if (!row) return state;
  const phase = legacyPhase ?? (row.eventTriggers.length ? "revealed" : row.liquid === undefined ? "gap" : null);
  return updateSettlement(state, route, row, phase);
}

export function previewSandboxSettlement(state) {
  const { opening, route, externalEvents } = state;
  const phase = route.pendingSettlement?.phase ?? legacyPendingPhase(route);
  if (!phase) return null;
  const row = nextSandboxRow(state, 1, true);
  if (!row) return null;
  const events = [...route.actions, ...(externalEvents ?? [])];
  const upcomingEffects = row.eventTriggers.flatMap((event) =>
    (event.effect.effects ?? []).flatMap((effect) => {
      const startAge = Math.max(row.age + 1, event.age + effect.offset);
      const endAge = Math.min(opening.end, lifeEffectEnd(event, effect, events) - 1);
      return effect.amount > 0 && startAge <= endAge
        ? [{ name: `${event.name} · ${effect.name}`, type: effect.type, amount: effect.amount, startAge, endAge }] : [];
    }));
  return { phase, row, upcomingEffects };
}

export function settleSandboxYear(state) {
  const preview = previewSandboxSettlement(state);
  if (!preview) return state;
  const { pendingSettlement, pendingEvent, ...route } = state.route;
  return updateSettlement(state, route, preview.row, preview.row.liquid === undefined ? "gap" : null);
}

export function advanceSandbox(state, years) {
  if (state.route.pendingSettlement) return settleSandboxYear(state);
  const row = nextSandboxRow(state, years, false);
  return row ? updateSettlement(state, state.route, row) : state;
}

export function forkSandbox(state, age, { includeCurrent = false } = {}) {
  const { opening, route } = state;
  const last = Math.min(opening.end, route.age - (includeCurrent ? 0 : 1));
  if (!Number.isInteger(age) || age < opening.age || age > last) return state;
  const serial = state.serial + 1;
  const { pendingSettlement, pendingEvent, ...forkedRoute } = route;
  return {
    ...state, serial, branches: [...state.branches, route],
    route: { ...forkedRoute, id: serial, title: `${age} 岁的分支 ${serial - 1}`, age, revealed: age - 1 },
  };
}

export function selectSandboxRoute(state, id) {
  const selection = state.branches.find((route) => route.id === id);
  if (!selection) return state;
  return { ...state, route: selection, branches: [...state.branches.filter((route) => route.id !== id), state.route] };
}

export function goalProgress(goal, rows, openingAssets = 0) {
  const row = rows.filter((item) => item.age <= goal.age && item.liquid !== undefined && !item.projected).at(-1);
  const value = goal.kind === "cash" ? row?.liquid ?? openingAssets
    : goal.kind === "home" ? Number(Boolean(row?.home)) : Number(Boolean(row?.retired));
  const firstGap = rows.find((item) => item.gap > 0.005);
  const due = Boolean((firstGap ?? rows.at(-1))?.age >= goal.age);
  const reached = row?.age === goal.age && value >= (goal.kind === "cash" ? goal.amount - 0.005 : 1);
  const blocked = Boolean(firstGap?.age <= goal.age);
  const status = blocked ? "blocked" : reached ? "reached" : due ? "missed" : "pending";
  return { value, reached, due, status, asOfAge: row?.age ?? null };
}

export function stressSandbox(state, route = state.route, trials = 64, options) {
  const paths = Array.from({ length: trials }, (_, index) => ({
    id: String(index + 1), seed: Math.imul(state.seed + 71 * (index + 1), 0x45d9f3b),
  }));
  return assessSandbox(state, route, {
    market: "synthetic", currency: "CNY", basis: "constant-purchasing-power", method: "synthetic", paths,
  }, options);
}

export function assessSandbox(state, route, scenarios, {
  coverage = 0.9, reserve = 0, compareWithdrawals = false, essentialShare = 0.7,
} = {}) {
  const { opening, externalEvents } = state;
  if (scenarios.currency !== (opening.currency ?? "CNY") || !scenarios.paths.length || !(coverage > 0 && coverage <= 1)
    || !Number.isFinite(reserve) || reserve < 0 || !(essentialShare >= 0 && essentialShare <= 1)) {
    throw new RangeError("Invalid scenario currency, coverage, reserve or essential share");
  }
  const retirementTrials = [];
  const outcomes = scenarios.paths.map((path) => {
    const marketPath = scenarios.currency === "USD" ? path : undefined;
    const rows = simulate(opening, route, path.seed ?? state.seed, opening.end, true, { marketPath, externalEvents });
    if (compareWithdrawals) retirementTrials.push(compareRetirementPath(rows, { essentialShare, reserve }));
    const gap = rows.find((row) => row.gap > 0.005);
    const finalBalance = gap ? null : rows.at(-1).liquid;
    return { id: path.id, firstGap: gap ? { age: gap.age, amount: gap.gap } : null, finalBalance,
      passes: !gap && finalBalance >= reserve - 0.005,
      required: requiredCapital(rows, rows.map(({ factor }) => factor), reserve) };
  });
  const capital = outcomes.map(({ required }) => required).sort((a, b) => a - b);
  const gaps = outcomes.flatMap(({ firstGap }) => firstGap ? [firstGap.age] : []);
  const passed = outcomes.filter(({ passes }) => passes).length;
  const required = capital[Math.ceil(outcomes.length * coverage) - 1];
  const { paths, ...market } = scenarios;
  return {
    passed, trials: outcomes.length, coverage, observedCoverage: passed / outcomes.length, reserve,
    earliest: gaps.length ? Math.min(...gaps) : null, required, additional: Math.max(0, required - opening.assets),
    market, outcomes,
    ...(compareWithdrawals ? { retirement: summarizeRetirement(retirementTrials) } : {}),
  };
}

export function restoreSandbox(raw) {
  try {
    const state = JSON.parse(raw);
    const { opening, route, branches } = state;
    if (
      state.version !== 1 || !opening || !Array.isArray(branches)
      || Object.keys(openingDefaults).some((key) => !Number.isFinite(opening[key]))
      || opening.age < 18 || opening.end > 110 || opening.age >= opening.end
      || !Number.isInteger(state.seed) || !Number.isInteger(state.serial)
      || [route, ...branches].some((item) =>
        !item || !Number.isInteger(item.id) || typeof item.title !== "string"
        || !Number.isInteger(item.age) || item.age < opening.age || item.age > opening.end + 1
        || !Number.isInteger(item.revealed) || !Array.isArray(item.actions) || !Array.isArray(item.goals)
        || (item.pendingSettlement !== undefined && !validPendingSettlement(item, opening.end))
        || item.actions.some((action) => !actionTypes.includes(action.type)
          || (action.type === "life" && (!Number.isInteger(action.id) || !validLifeEvent(action, opening.age, opening.end))))
        || item.goals.some((goal) => !goalTypes.includes(goal.kind))
      )
    ) return newSandbox();
    validateScenario(opening, state.marketPath, state.externalEvents);
    if (state.marketPath?.method === "paired-constant") return newSandbox();
    return state;
  } catch {
    return newSandbox();
  }
}

function validPendingSettlement(route, endAge) {
  const pending = route.pendingSettlement;
  return pending && (pending.phase === "revealed" || pending.phase === "gap")
    && pending.age === route.age && pending.age <= endAge
    && route.revealed === (pending.phase === "revealed" ? pending.age - 1 : pending.age)
    && Array.isArray(pending.eventIds) && pending.eventIds.every((id) => typeof id === "string")
    && new Set(pending.eventIds).size === pending.eventIds.length;
}
