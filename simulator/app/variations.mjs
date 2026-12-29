import { entryMarkup, handleTypographyAction } from "./entry-typography.mjs";
import {
  addMilestone, applyScenario, assumptions, compare, draft, editGoal, editMilestone, goalList,
  ledgerDetail, openingForm, planAge, responseForm, routePicker, translate,
} from "./variations-forms.mjs";
import { accountSnapshot, SCENARIOS } from "./variations-model.mjs";
import { defaultEventProfile } from "./life-events.mjs";
import {
  goalProgress, newSandbox, openingDefaults, previewSandboxSettlement, restoreSandbox,
  revealSandbox, sandboxView, selectSandboxRoute, simulate,
} from "./sandbox.mjs";

const paths = {
  timeline: '<path d="m3 17 6-6 4 4 8-9m-5 0h5v5"/>',
  sliders: '<path d="M4 3v7m0 4v7m8-18v3m0 4v11m8-18v11m0 4v3M1 10h6m2-4h6m2 8h6"/>',
  ledger: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 3v18m3-12h5m-5 4h5m-5 4h3"/>',
  wallet: '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 10h18m-6 5h3"/>',
  growth: '<path d="m3 17 6-6 4 3 8-9m-6 0h6v6"/>',
  college: '<path d="m2 9 10-5 10 5-10 5zM6 11v6c3 3 9 3 12 0v-6m4-2v7"/>',
  flag: '<path d="M5 21V3c5-4 9 4 15 0v11c-6 4-10-4-15 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10m0-2c0-5 12-1 12-7"/>',
  swap: '<path d="M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4"/>',
  plane: '<path d="m3 16 3 1 13-7c3-2 1-4-1-3l-5 2-5-5-2 1 3 6-4 2-3-2-1 1zM3 21h18"/>',
  work: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V4h8v3M3 12c6 4 12 4 18 0m-9 1v3"/>',
  home: '<path d="m3 10 9-7 9 7M5 9v12h14V9m-10 12v-8h6v8"/>',
  bank: '<path d="m3 8 9-5 9 5zM3 21h18M5 11v7m7-7v7m7-7v7"/>',
  savings: '<path d="M5 9C5 6 10 4 15 6l3-2v5l3 2v5h-3l-1 4h-3l-1-3H9l-1 3H5l-1-5c-3 0-3-3-2-4m7-3h4m4 4h.01"/>',
  settings: '<path d="m9.4 3-.6 2.3-2 .9-2.2-.7-2.5 4.3 1.6 1.6v2.3l-1.6 1.6 2.5 4.3 2.2-.6 2 .9.6 2.1h5.2l.6-2.1 2-.9 2.2.6 2.5-4.3-1.6-1.6v-2.3l1.6-1.6-2.5-4.3-2.2.7-2-.9-.6-2.3z"/><circle cx="12" cy="12.4" r="3"/>',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.flag}</svg>`;

const screen = document.querySelector("#screen");
const dock = document.querySelector(".action-dock");
const dialog = document.querySelector("#editor");
const cnyKey = "lifewealth-sandbox";
const usdKey = "lifewealth-sandbox-usd";
const activeCurrencyKey = "variations.activeCurrency";
const readSave = (key) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const saved = (readSave(activeCurrencyKey) === "USD" && readSave(usdKey)) || readSave(cnyKey);
let state = saved ? restoreSandbox(saved) : newSandbox({ ...openingDefaults, eventProfile: defaultEventProfile }, 1844);
let data;
let scenarioIndex = 0;
let ledgerMode = "simulated";
let returnFocus;
const announce = (message) => { document.querySelector("#announcement").textContent = message; };
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const currency = () => state.opening.currency ?? "CNY";
const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency: currency(), maximumFractionDigits: 2 }).format(value);
const compact = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency: currency(), notation: "compact", maximumFractionDigits: 1 }).format(value);
const signed = (value) => value > 0 ? "+" + compact(value) : compact(value);
const age = () => Math.min(state.route.age, state.opening.end);
const heading = (title) => `<header class="screen-heading"><h1 tabindex="-1">${title}</h1><span class="age-pill">Age ${age()}</span><button class="icon-button" data-action="settings" aria-label="Settings">${icon("settings")}</button></header>`;
const accountRow = (label, value) => `<div class="account-row"><span>${escape(label)}</span><strong>${escape(typeof value === "number" ? money(value) : value)}</strong></div>`;

function chart(rows, marks) {
  const { opening } = state;
  const low = Math.min(0, ...rows.map(({ value }) => value));
  const high = Math.max(1, ...rows.map(({ value }) => value));
  const coordinates = rows.map(({ age, value }) => [6 + (age - opening.age) / (opening.end + 1 - opening.age) * 290,
    96 - (value - low) / (high - low) * 86]);
  const slopes = coordinates.slice(1).map(([x, y], i) => (y - coordinates[i][1]) / (x - coordinates[i][0]));
  const tangents = coordinates.map((_, i) => i === 0 ? slopes[0] : i === coordinates.length - 1 ? slopes.at(-1)
    : slopes[i - 1] * slopes[i] <= 0 ? 0 : 2 / (1 / slopes[i - 1] + 1 / slopes[i]));
  let line = `M${coordinates[0].join(" ")}`;
  for (let i = 1; i < coordinates.length; i++) {
    const [x0, y0] = coordinates[i - 1];
    const [x, y] = coordinates[i];
    const third = (x - x0) / 3;
    line += ` C${x0 + third} ${y0 + third * tangents[i - 1]},${x - third} ${y - third * tangents[i]},${x} ${y}`;
  }
  const current = coordinates[Math.min(state.route.age - opening.age, coordinates.length - 1)];
  const nodes = [...new Set(marks)].map((year) => coordinates[year - opening.age]).filter(Boolean);
  return `<svg class="chart" viewBox="0 0 302 108" preserveAspectRatio="none" role="img" aria-label="Net worth over time">
    <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#18181B" stop-opacity=".065"/><stop offset="1" stop-color="#18181B" stop-opacity="0"/></linearGradient></defs>
    <path d="M6 99H296" stroke="#DCD7CC" stroke-width=".7"/><path d="${line} L${coordinates.at(-1)[0]} 99H6Z" fill="url(#area)"/><path class="chart-path" d="${line}"/>
    ${nodes.map(([x, y]) => `<circle class="chart-node" cx="${x}" cy="${y}" r="3.5"/>`).join("")}
    <circle class="chart-today" cx="${current[0]}" cy="${current[1]}" r="5"/></svg>
    <div class="axis"><span>${age() === opening.age ? "Today · " : ""}${opening.age}</span><span>${Math.round((opening.age + opening.end) / 2)}</span><span>${opening.end}</span></div>`;
}

const typeIcons = { life: "flag", buy: "home", sell: "home", work: "work", retire: "flag", income: "growth", expense: "wallet", allocation: "growth", budget: "savings" };
const actionNames = { life: "Life event", buy: "Buy a home", sell: "Sell a home", work: "Change work income", retire: "Retire", income: "Extra income", expense: "Extra expense", allocation: "Change investments", budget: "Change living costs" };
const milestones = () => [
  ...state.route.actions.map((action) => ({ id: "action:" + action.id, age: action.age, name: action.name || actionNames[action.type],
    icon: typeIcons[action.type], category: actionNames[action.type], amount: action.type === "expense" ? -action.amount : action.amount })),
  ...state.route.goals.map((goal) => ({ id: "goal:" + goal.id, age: goal.age, name: goal.name || "Goal", icon: "flag",
    category: `Goal · ${goalProgress(goal, data.rows, state.opening.assets).status}`, amount: goal.amount })),
  ...data.rows.flatMap((row) => row.eventTriggers.filter(({ source }) => source !== "route").map((event) => ({
    id: "year:" + row.age, age: row.age, name: event.name, icon: "flag", category: "Event",
    amount: row.eventFlows.filter(({ eventId }) => eventId === event.eventId).reduce((sum, line) => sum + line.change, 0),
  }))),
].sort((a, b) => a.age - b.age);

function projection(route = state.route) {
  const plan = { ...state, externalEvents: state.externalEvents ?? [] };
  const rows = simulate(plan.opening, route, plan.seed, plan.opening.end, false, plan);
  return { completion: rows.at(-1), gap: rows.find((row) => row.liquid === undefined) };
}

function timeline() {
  const pending = previewSandboxSettlement(state);
  const actual = [{ age: state.opening.age, value: state.opening.assets },
    ...data.rows.filter((row) => row.netWorth !== undefined).map((row) => ({ age: row.age + 1, value: row.netWorth }))];
  const stops = milestones();
  const values = pending ? actual : (() => {
    // Preserve the projection without disclosing the seeded draws awaiting the player.
    const plan = { ...state, externalEvents: state.externalEvents ?? [] };
    const rows = simulate(plan.opening, state.route, plan.seed, plan.opening.end, false, plan);
    return [...actual, ...rows.filter((row) => row.age >= state.route.age && row.netWorth !== undefined)
      .map((row) => ({ age: row.age + 1, value: row.netWorth }))];
  })();
  const current = { id: "baseline", name: "Current portfolio", age: age(), icon: "wallet", category: "Current", amount: data.latest?.netWorth ?? state.opening.assets };
  const shown = [current, ...stops];
  return heading("Timeline") + `<section class="hero" aria-label="Net worth"><div class="hero-top">
    <p class="hero-value">${compact(values.at(-1).value)} <span>at ${Math.min(values.at(-1).age, state.opening.end)}</span></p>
    <span class="status-pill"><i class="dot"></i>${pending ? "Awaiting settlement" : data.done ? "Complete" : "In progress"}</span></div>
    <p class="hero-sub">${pending || data.done ? "Recorded net worth" : "Projected net worth"}</p>${chart(values, stops.map((stop) => stop.age))}</section>
    ${pending ? `<div class="section-heading"><h2>${pending.row.eventTriggers.length ? escape(translate(pending.row.eventTriggers[0].name)) : "Funding shortfall"}</h2><button class="text-button" data-action="review">Review year</button></div>` : ""}
    <section aria-labelledby="life-title"><div class="section-heading"><h2 id="life-title">Life trajectory</h2><button class="text-button" data-action="add">${icon("plus")}Add milestone</button></div>
    <ol class="milestones">${shown.map((item, i) => `<li><button class="milestone ${i === 0 ? "current" : ""}" data-milestone="${escape(item.id)}">
      <span class="milestone-symbol">${icon(item.icon)}</span><span class="milestone-copy"><strong>${escape(translate(item.name))}</strong>
      <small>${i === 0 ? '<i class="dot"></i>' : ""}Age ${item.age} · ${escape(item.category)}${i > 0 && item.age < state.route.age && !item.id.startsWith("goal:") ? " · Done" : ""}</small></span>
      <span class="milestone-amount ${item.amount < 0 ? "expense" : ""}">${item.amount === undefined ? "" : i === 0 ? compact(item.amount) : signed(item.amount)}</span></button></li>`).join("")}</ol></section>`;
}

function sandbox() {
  const scenario = SCENARIOS[scenarioIndex];
  const candidate = applyScenario(state, scenario);
  const baseline = projection();
  const { completion, gap } = projection(candidate?.route ?? state.route);
  const difference = candidate && !gap && !baseline.gap ? completion.liquid - baseline.completion.liquid : null;
  const origin = { id: "origin", name: "Current portfolio", age: age(), icon: "wallet", amount: data.liquid };
  const target = { id: "target", name: gap ? "First shortfall" : "End of plan", age: completion.age, icon: "flag", amount: gap ? -gap.gap : completion.liquid };
  const stops = [origin, ...[...scenario.events, target].sort((a, b) => a.age - b.age)];
  const points = stops.map((_, i) => ({ x: i === 0 ? 40 : i % 2 ? 16 : 84, y: 40 + i * 92 }));
  const height = stops.length * 92;
  const connections = points.slice(1).map((point, i) => {
    const previous = points[i];
    const x0 = previous.x * 3.42, x = point.x * 3.42;
    const middle = (previous.y + point.y) / 2, sign = Math.sign(x - x0), radius = 14;
    return `<path d="M${x0} ${previous.y} V${middle - radius} Q${x0} ${middle} ${x0 + sign * radius} ${middle} H${x - sign * radius} Q${x} ${middle} ${x} ${middle + radius} V${point.y}" class="future-path"/>`;
  }).join("");
  return `<header class="screen-heading page-heading"><h1 tabindex="-1">Sandbox</h1><button class="variation-badge" data-action="cycle" aria-label="${scenario.name}, switch scenario"><i class="dot"></i>${scenario.name}</button></header>
    <button class="scenario-switcher" data-action="cycle" aria-label="Switch scenario: ${escape(scenario.title)}">${icon("branch")}<span><strong>Switch scenario: ${escape(scenario.title)}</strong><small>${difference === null ? "" : signed(difference) + " net impact · "}Tap to cycle</small></span>${icon("swap")}</button>
    <section class="journey-map" aria-label="Scenario milestones, in age order" style="--map-height:${height}px">
      <svg class="journey-connections" viewBox="0 0 342 ${height}" preserveAspectRatio="none" fill="none" aria-hidden="true">${connections}</svg>
      <ol class="journey-stops">${stops.map((stop, i) => {
        const meta = `Age ${stop.age} · ${stop.id === "origin" ? compact(stop.amount) : signed(stop.amount * (currency() === "CNY" && stop !== origin && stop !== target ? 5 : 1))}`;
        return `<li class="journey-stop ${i === 0 ? "origin" : i % 2 ? "left" : "right"} ${i === 1 ? "divergence" : ""} ${i > 1 ? "future" : ""}" style="--node-x:${points[i].x}%;--node-y:${points[i].y}px"><button class="journey-node" data-preview-stop="${escape(stop.id)}" aria-label="${escape(stop.name)}, ${meta}">${icon(stop.icon)}${i === 1 ? '<i class="branch-dot"></i>' : ""}</button><div class="journey-label"><strong>${escape(stop.name)}</strong><small>${meta}</small></div></li>`;
      }).join("")}</ol>
    </section><div class="sandbox-context"><button class="text-button" data-action="branch-year">Branch from a year</button><button class="text-button" data-action="routes">Your timelines</button></div>
    <div class="sandbox-context"><button class="text-button" data-action="goals">Your goals</button><button class="text-button" data-action="risk">Risk and comparison</button></div>
    <div class="sandbox-context"><a class="text-button" href="./lifecycle-study.html">China–US lifecycle study</a></div>
    ${candidate ? "" : '<p class="note scenario-limit">This scenario needs an earlier route or a longer time horizon.</p>'}`;
}

function ledger() {
  const actual = ledgerMode === "actual";
  const sample = actual ? accountSnapshot(null, "actual") : null;
  const { balances, latest } = data;
  const groups = actual ? [
    ["Cash", [["Checking", sample.checking, "bank"], ["High-Yield Savings", sample.savings, "savings"]]],
    ["Investments", [["Baseline Portfolio", sample.portfolio, "growth"], ["Retirement 401(k)", sample.retirement, "wallet"]]],
  ] : [
    ["Cash", [["Cash balance", balances.cash, "bank"]]],
    ["Investments", [["Stocks", balances.stock, "growth"], ["Bonds", balances.bond, "wallet"]]],
    ["Property", [["Home value", latest?.home ?? 0, "home"], ["Mortgage balance", -(latest?.debt ?? 0), "wallet"]]],
  ];
  const net = sample?.net ?? latest?.netWorth ?? state.opening.assets;
  const liabilities = sample?.liabilities ?? latest?.debt ?? 0;
  const display = actual ? (value) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value) : money;
  return `<header class="screen-heading page-heading ledger-heading"><h1 tabindex="-1">Ledger</h1><div class="ledger-modes" role="group" aria-label="Ledger mode">
    ${["simulated", "actual"].map((mode) => `<button data-mode="${mode}" aria-pressed="${mode === ledgerMode}">${mode === ledgerMode ? '<i class="dot"></i>' : ""}${mode === "simulated" ? "Simulated" : "Actual"}</button>`).join("")}</div></header>
    <section class="balance-summary" aria-label="Net worth summary"><div class="balance-top"><div><p class="balance-label">Total net worth</p><p class="balance-total" id="net-worth-total">${display(net)}</p></div><span class="status-pill">${actual ? "Sample balances" : `<i class="dot"></i>${latest ? "End of age " + latest.age : "Opening balance"}`}</span></div>
    <div class="balance-split"><div><small>Assets</small><strong id="assets-total">${display(net + liabilities)}</strong></div><div><small>Liabilities</small><strong id="liabilities-total">${display(-liabilities)}</strong></div></div></section>
    ${groups.map(([group, rows]) => `<section class="account-group" aria-label="${group}"><div class="account-group-heading"><h2>${group}</h2><span>${display(rows.reduce((sum, [, value]) => sum + value, 0))}</span></div><div class="account-group-card">${rows.map(([label, value, symbol]) => `<div class="balance-account"><span class="account-icon">${icon(symbol)}</span><span class="account-name">${label}</span><strong>${display(value)}</strong></div>`).join("")}</div></section>`).join("")}
    <div class="ledger-context"><p>${actual ? "Demo snapshot · No accounts connected." : escape(translate(state.route.title))}</p>${actual ? "" : `<button class="text-button" data-action="annual-ledger">View annual activity ${icon("ledger")}</button>`}</div>`;
}

const views = { entry: entryMarkup, timeline, sandbox, ledger };

function render(focusKey) {
  data = sandboxView(state);
  const hash = location.hash.slice(1);
  const name = Object.hasOwn(views, hash) ? hash : "entry";
  const scroll = screen.scrollTop;
  document.querySelector(".app-viewport").classList.toggle("at-entry", name === "entry");
  document.querySelector(".tab-bar").hidden = name === "entry";
  dock.hidden = name === "entry" || name === "ledger";
  screen.innerHTML = views[name]();
  dock.innerHTML = name === "sandbox"
    ? `<button class="primary" data-action="apply-scenario" ${applyScenario(state, SCENARIOS[scenarioIndex]) ? "" : "disabled"}>Apply to Timeline</button>`
    : `<button class="primary" data-action="${data.pendingSettlement ? "review" : "step"}" ${data.done ? "disabled" : ""}>${data.done ? "Plan complete" : data.pendingSettlement ? "Review age " + age() : "Step +1 Yr"}</button>`;
  for (const link of document.querySelectorAll(".tab-bar a")) {
    if (link.hash === "#" + name) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = name === "entry" ? "Variations" : `${name[0].toUpperCase() + name.slice(1)} · Variations`;
  screen.scrollTop = scroll;
  if (focusKey) document.querySelector(focusKey)?.focus({ preventScroll: true });
}

function openDialog(title, content) {
  if (!dialog.open) returnFocus = document.activeElement;
  dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title" tabindex="-1">${escape(title)}</h2><button class="icon-button" data-action="close" aria-label="Close dialog">${icon("close")}</button></div>${content}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector("h2").focus({ preventScroll: true });
}

function commit(next, message, { toTimeline = false, close = true, persist = true } = {}) {
  state = next.route.pendingSettlement || !(next.route.pendingEvent || next.route.revealed === next.route.age) ? next : revealSandbox(next);
  if (persist) {
    try {
      localStorage.setItem(currency() === "USD" ? usdKey : cnyKey, JSON.stringify(state));
      localStorage.setItem(activeCurrencyKey, currency());
    }
    catch { message = `${message ?? ""} Browser storage is unavailable.`.trim(); }
  }
  if (close && dialog.open) dialog.close();
  if (toTimeline && location.hash !== "#timeline") location.hash = "#timeline";
  else render();
  if (message) announce(message);
}

const ui = { openDialog, commit, money, compact, signed, escape, accountRow, icon, currency,
  hasOtherCurrency: () => Boolean(readSave(currency() === "USD" ? cnyKey : usdKey)),
  getState: () => state, getView: () => data, getDialog: () => dialog };

function review() {
  const preview = previewSandboxSettlement(state);
  if (preview) responseForm(ui, preview);
}

function advance(years) {
  const next = revealSandbox(state, years);
  commit(next, next.route.pendingSettlement ? "Review this year before settlement." : "Year settled.");
  if (next.route.pendingSettlement) review();
}

function showMilestone(value) {
  if (value === "baseline") return openDialog("Current portfolio", `<p class="detail-value">${money(data.liquid)}</p>
    ${accountRow("Cash", data.balances.cash)}${accountRow("Stocks", data.balances.stock)}${accountRow("Bonds", data.balances.bond)}
    <button class="secondary" data-action="branch-year">Browse years</button>`);
  const [kind, id] = value.split(":");
  if (kind === "year") return ledgerDetail(ui, Number(id));
  if (kind === "goal") return editGoal(ui, Number(id));
  return editMilestone(ui, Number(id));
}

const actions = {
  settings: () => assumptions(ui), opening: () => openingForm(ui), add: () => addMilestone(ui),
  "switch-currency": () => {
    const savedRoute = readSave(currency() === "USD" ? cnyKey : usdKey);
    if (savedRoute) commit(restoreSandbox(savedRoute), "Opened saved timeline.", { toTimeline: true });
  },
  draft: () => draft(ui), routes: () => routePicker(ui), goals: () => goalList(ui), goal: () => editGoal(ui),
  risk: () => compare(ui), "branch-year": () => planAge(ui), "annual-ledger": () => ledgerDetail(ui),
  close: () => dialog.close(), home: () => dialog.close(), review,
  cycle: () => { scenarioIndex = (scenarioIndex + 1) % SCENARIOS.length; render('[data-action="cycle"]'); },
  step: () => advance(1),
  "fast-forward": () => advance(5),
  "apply-scenario": () => {
    const next = applyScenario(state, SCENARIOS[scenarioIndex]);
    if (next) commit(next, `${next.route.title} applied to Timeline.`, { toTimeline: true });
  },
};

document.addEventListener("click", (event) => {
  const target = event.target.closest("button,a[data-action]");
  if (!target) return;
  const typography = handleTypographyAction(target);
  if (typography) { render(typography.focus); if (typography.announcement) announce(typography.announcement); return; }
  const { action, mode, milestone, route, previewStop } = target.dataset;
  if (mode) { ledgerMode = mode; render(`[data-mode="${mode}"]`); return; }
  if (milestone) return showMilestone(milestone);
  if (route !== undefined) return commit(selectSandboxRoute(state, Number(route)), "Timeline selected.", { toTimeline: true });
  if (previewStop) {
    const item = SCENARIOS[scenarioIndex].events.find(({ id }) => id === previewStop);
    if (item) openDialog(item.name, `<p class="detail-value">${signed(item.amount * (currency() === "CNY" ? 5 : 1))}</p><p class="detail-meta">Age ${item.age} · One-time cash flow</p><button class="secondary" data-action="close">Done</button>`);
    else if (previewStop === "origin") showMilestone("baseline");
    else compare(ui);
    return;
  }
  if (Object.hasOwn(actions, action)) actions[action]();
});

dialog.addEventListener("close", () => { if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true }); });
dialog.addEventListener("click", (event) => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
});
window.addEventListener("hashchange", () => {
  if (dialog.open) dialog.close();
  render();
  screen.scrollTop = 0;
  screen.querySelector("h1")?.focus({ preventScroll: true });
});
window.addEventListener("storage", ({ key, newValue }) => {
  if (key === (currency() === "USD" ? usdKey : cnyKey) && newValue && newValue !== JSON.stringify(state)) {
    commit(restoreSandbox(newValue), "Timeline updated.", { close: false, persist: false });
  }
});
for (const node of document.querySelectorAll("[data-icon]")) node.innerHTML = icon(node.dataset.icon);
commit(state);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(console.warn);
