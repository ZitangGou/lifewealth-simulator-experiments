import {
  actionTypes, forkSandbox, goalProgress, goalTypes, newSandbox, openingDefaults,
  previewSandboxSettlement, restoreSandbox, revealSandbox, sandboxView, selectSandboxRoute, settleSandboxYear, stressSandbox,
} from "./sandbox.mjs";
import { actionEndAge, defaultEventProfile, lifeEffectTypes, lifeEventEffects, lifeEventFromTemplate,
  lifeEventTemplates, propertyDivisionAdjustment, validLifeEvent, validPropertyDivision } from "./life-events.mjs";
import { mountRouteMap } from "./route-map.mjs";

const at = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 0 });
const short = (value) => Math.abs(value) >= 10_000 ? `${number.format(value / 10_000)} 万` : money.format(value);
const format = (value) => money.format(value);
const signed = (value) => value > 0 ? `+${short(value)}` : short(value);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const titles = {
  life: "人生事件",
  buy: "买房", sell: "卖房", budget: "调整生活开支", work: "调整工作收入", allocation: "调整投资配置",
  retire: "退休", expense: "安排一笔支出", income: "加入一笔收入",
};
const goalNames = { cash: "资金目标", home: "购房目标", retire: "退休目标" };
const panels = ["timeline", "goals", "ledger", "risk"];
const dialog = at("editor");
const sheet = at("sheet");
const form = at("editor-form");
const key = "lifewealth-sandbox";
const saved = readLocal();
let state = saved ? restoreSandbox(saved) : newSandbox({ ...openingDefaults, eventProfile: defaultEventProfile }, 1844);
let current = "timeline";
let data;
let editor;
let selectedAge;
let comparison;
let canSave = true;
let routeMap;
let browsingAge;
const panelScroll = new Map();

function readLocal() {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(state));
    canSave = true;
  } catch { canSave = false; }
}

const button = (label, attribute, value, style = "text-action") =>
  `<button type="button" class="${style}" data-${attribute}="${esc(value)}">${esc(label)}</button>`;
const selectHtml = (name, label, list, selected) => `<label>${label}<select name="${name}" id="field-${name}">
  ${list.map(([id, text]) => `<option value="${esc(id)}" ${id === selected ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
const numberField = (id, label, value, min = 0, max = 100_000, step = "any") => `<label>${label}
  <input type="number" name="${id}" value="${value}" min="${min}" max="${max}" step="${step}" inputmode="${step === 1 ? "numeric" : "decimal"}" required></label>`;
const amountField = (id, label, value) => numberField(id, `${label}（万元）`, value / 10_000);
const textField = (id, label, value, placeholder = "") => `<label>${label}<input name="${id}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="42"></label>`;
const pairs = (...fields) => `<div class="pair">${fields.join("")}</div>`;
const rowsHtml = (rows) => `<dl class="row-list">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;

function describe(action) {
  const name = action.name || titles[action.type];
  const suffix = {
    life: () => `${lifeEventEffects(action).length} 项收支影响`,
    buy: () => `首付 ${short(action.down)}`,
    sell: () => `成交价 ${short(action.amount)}`,
    work: () => `年收入 ${short(action.amount)}`,
    allocation: () => `股票 ${number.format(action.stock * 100)}% · 债券 ${number.format(action.bond * 100)}%`,
    budget: () => `日常 ${short(action.living)} / 年`,
    expense: () => short(action.amount),
    income: () => short(action.amount),
  }[action.type]?.();
  return suffix ? `${name} · ${suffix}${action.years > 1 ? ` / 年，持续 ${action.years} 年` : ""}` : name;
}

function scheduledThrough(action) {
  return actionEndAge(action, [...state.route.actions, ...(state.externalEvents ?? [])]);
}

function renderTimeline() {
  const { route, opening } = state;
  const { liquid, latest, done, pendingSettlement } = data;
  const age = Math.min(route.age, opening.end);
  const marks = new Map([
    ...route.goals.map(({ age }) => [age, "goal"]),
    ...route.actions.map(({ age }) => [age, "action"]),
    ...data.rows.filter((row) => row.eventTriggers.length).map(({ age }) => [age, "event"]),
  ]);
  if (pendingSettlement?.eventIds.length) marks.set(age, "event");
  routeMap?.destroy();
  at("life-overview").innerHTML = `
    <div class="route-readout">
      <div>
        <p class="route-position">${done ? "规划已结束" : "当前年龄"}</p>
        <h1 id="current-age" tabindex="-1">${age}<small>岁</small></h1>
      </div>
      <div class="map-summary">
        <button type="button" class="map-stat" data-dialog="assets">
          <span>${done ? "期末" : "年初"}可动用资产 <span aria-hidden="true">↗</span></span>
          <strong>${format(liquid)}</strong>
        </button>
      </div>
    </div>
    <div class="route-atlas">
      <div class="route-plot" id="route-plot">
        <canvas aria-hidden="true"></canvas>
        <span class="route-cursor" aria-hidden="true"></span>
        <input id="map-range" type="range" min="${opening.age}" max="${opening.end}" value="${browsingAge ?? age}" aria-label="浏览年龄">
      </div>
      <div class="route-scale"><span>${opening.age} 岁</span><span>拖动选择年龄</span><span>${opening.end} 岁</span></div>
    </div>
    <div class="route-tools">
      <button type="button" class="step-year" data-step="-1" aria-label="前一年">‹</button>
      <button type="button" class="route-years" data-dialog="years">选年份</button>
      <button type="button" class="step-year" data-step="1" aria-label="后一年">›</button>
    </div>
    <section id="map-peek" class="map-peek" aria-label="选中年份" hidden></section>`;
  routeMap = mountRouteMap(at("route-plot"), { start: opening.age, end: opening.end, now: age, marks, select: renderMapYear });
  renderMapYear(browsingAge ?? age, true);

  at("advance-dock").innerHTML = done ? button("查看目标", "panel", "goals", "primary dock-main")
    : pendingSettlement ? button(`${pendingSettlement.phase === "gap" ? "重新结算" : "确认结算"} ${age} 岁`, "settle-event", age, "primary dock-main")
      : button(`推进一年 · ${age} 岁`, "advance", 1, "primary dock-main")
        + (age < opening.end ? button("快进 ≤ 5 年", "advance", 5, "utility dock-jump") : "");
  const preview = previewSandboxSettlement(state);
  at("year-result").hidden = !(preview || latest);
  at("year-result").innerHTML = preview ? responseCard(preview) : latest ? settlementCard(latest) : "";

  document.querySelector('[data-dialog="decision"]').hidden = done;
  const upcoming = route.actions.filter((action) => scheduledThrough(action) > route.age).toSorted((a, b) => a.age - b.age);
  const goal = route.goals.filter((item) => item.age > age).toSorted((a, b) => a.age - b.age)[0];
  const next = goal ? `<button type="button" class="next-stop" data-browse-age="${goal.age}">
    <span class="decision-age">${goal.age}<small>岁</small></span><span><small class="stop-detail">下一个目标</small><strong>${esc(goal.name || goalNames[goal.kind])}</strong></span>
    <i aria-hidden="true">→</i>
  </button>` : "";
  at("schedule").innerHTML = (upcoming.length
    ? `<ul class="decision-list">${upcoming.map(decisionRow).join("")}</ul>`
    : done ? '<p class="empty">拖到走过的年龄，可以从那一年开分支。</p>'
      : `<div class="starter-decisions">
        <button type="button" data-quick-buy="${Math.max(age, Math.min(35, opening.end))}">
          <span class="starter-symbol" aria-hidden="true">⌂</span><strong>安排买房</strong><i aria-hidden="true">↗</i>
        </button>
        <button type="button" data-plan-life="${age}">
          <span class="starter-symbol" aria-hidden="true">＋</span><strong>安排人生事件</strong><i aria-hidden="true">↗</i>
        </button>
      </div>`) + next;
}

function renderMapYear(year, committed) {
  const { opening, route } = state;
  const age = Math.min(route.age, opening.end);
  const status = year < route.age ? "已结算" : year === age ? "当前" : "未来";
  at("map-range").setAttribute("aria-valuetext", `${year} 岁，${status}`);
  at("life-overview").dataset.view = year === age ? "now" : year < age ? "past" : "future";
  if (!committed) return;
  browsingAge = year === age ? undefined : year;
  document.querySelector('[data-step="-1"]').disabled = year === opening.age;
  document.querySelector('[data-step="1"]').disabled = year === opening.end;
  const peek = at("map-peek");
  peek.hidden = year === age;
  if (peek.hidden) return;
  const row = data.rows.find((row) => row.age === year && row.liquid !== undefined);
  const actions = route.actions.filter((action) => action.age <= year && year < scheduledThrough(action));
  const goals = route.goals.filter((goal) => goal.age === year);
  peek.innerHTML = `<div class="peek-heading"><h2 tabindex="-1" id="peek-title">${year} 岁${row ? "回看" : "计划"}</h2>
    ${button("回到当前", "back-now", "yes")}</div>
    ${row ? `<p class="peek-balance">年末可动用资产 <strong>${format(row.liquid)}</strong></p>`
      : `${actions.length ? `<ul class="decision-list">${actions.map(decisionRow).join("")}</ul>` : ""}
        ${goals.length ? rowsHtml(goals.map((goal) => ["到期目标", goal.name || goalNames[goal.kind]])) : ""}
        ${!actions.length && !goals.length ? '<p class="muted">这一年还没有安排决定。</p>' : ""}`}
    <div class="peek-actions">${row
      ? button("从这里开分支", "fork-preview", year, "utility") + button("看账本", "ledger-year", year)
      : button(`在 ${year} 岁安排决定`, "decision-year", year, "utility")}</div>`;
}

function decisionRow(action) {
  const label = describe(action);
  const edit = action.age >= state.route.age;
  const content = `<span class="decision-age">${action.age}<small>岁</small></span>
    <span class="decision-copy">${esc(label)}</span><span class="row-arrow" aria-hidden="true">${edit ? "↗" : "进行中"}</span>`;
  return `<li>${edit ? `<button type="button" class="decision-row" data-edit-action="${action.id}">${content}</button>`
    : `<div class="decision-row">${content}</div>`}</li>`;
}

function flowItems(row) {
  const shared = row.eventFlows.filter(({ source }) => source === "external")
    .reduce((total, { change }) => total + change, 0);
  return [
    ["工资", row.wages], ["养老金", row.pension], ["日常开支", -row.living],
    ["居住支出", -row.housingCost], ["房贷还款", -row.installment],
    ["房屋交易", row.housingTransaction], ["额外收支", row.extra + shared],
    ["突发事件", row.eventFlows.filter(({ source }) => source === "generated").reduce((sum, { change }) => sum + change, 0)],
  ];
}

function settlementCard(row) {
  const previous = data.rows.at(-2);
  const priorFlows = previous && flowItems(previous);
  const eventInChanges = previous && !previous.surprise && Math.abs(row.surprise?.change ?? 0) >= .01;
  const changed = previous ? flowItems(row).flatMap(([label, value], index) => {
    const delta = value - priorFlows[index][1];
    const name = label === "突发事件" && eventInChanges ? row.surprise.name : label;
    return Math.abs(delta) >= .01 ? [[name, signed(delta)]] : [];
  }) : [];
  const change = row.liquid - row.starting;
  return `<article class="year-card settlement">
    <div class="year-card-heading"><h2>${row.age} 岁已结算</h2>${button("查看账本", "ledger-year", row.age)}</div>
    <dl class="settlement-totals">
      <div><dt>收支结余</dt><dd>${signed(row.cashFlow)}</dd></div>
      <div><dt>投资损益</dt><dd>${signed(row.investedGain)}</dd></div>
      <div><dt>可动用资产变化</dt><dd class="${change < 0 ? "negative" : "positive"}">${signed(change)}</dd></div>
    </dl>
    ${row.surprise ? `<p class="settlement-note">${esc(row.surprise.name)} · ${signed(row.surprise.change)}</p>` : ""}
    ${changed.length ? `<details class="year-changes"><summary>查看较上年的收支变化</summary>${rowsHtml(changed)}</details>` : ""}
    ${row.skipped.length ? '<p class="settlement-note">有住房决定未执行，详情见账本。</p>' : ""}
  </article>`;
}

function responseCard({ row, upcomingEffects }) {
  const events = row.eventTriggers.map((event) => {
    const flows = row.eventFlows.filter(({ eventId }) => eventId === event.eventId);
    const compound = event.effect.basis === "compound";
    return { name: (compound ? event.name : flows[0]?.name || event.name) || "收支变化", compound, flows, context: event.context,
      change: flows.reduce((sum, { change }) => sum + change, 0) };
  });
  const breakdown = events.filter(({ compound }) => compound).flatMap(({ flows }) => flows);
  const upcoming = upcomingEffects.map(({ name, type, amount, startAge, endAge }) => {
    const ages = startAge === endAge ? `${startAge} 岁` : `${startAge}–${endAge} 岁`;
    const value = type === "wage-loss" ? `工资减少 ${number.format(amount * 100)}%`
      : signed(type === "expense" ? -amount : amount);
    return [`${ages} · ${name}`, `${value}${startAge === endAge ? "" : "／年"}`];
  });
  const required = row.gap > .005;
  const reasons = events.filter(({ context }) => context).map(({ name, context: { reason, probability } }) =>
    [name, `${reason} · 每年 ${number.format(probability * 100)}%`]);
  const familyIds = new Set(row.eventTriggers.filter(({ kind }) => kind === "family-illness").map(({ eventId }) => eventId));
  const familyCosts = row.eventFlows.some(({ eventId, type }) => familyIds.has(eventId) && type === "expense");
  const title = events.length === 1 ? events[0].name : events.length ? "本年发生了多件事"
    : required ? "本年资金不足" : "预计可以结算";
  return `<article class="year-card event-card ${required ? "deficit" : ""}" aria-labelledby="event-title">
    <div class="event-status">${row.age} 岁 · 待结算</div>
    <div class="event-heading"><h2 id="event-title">${esc(title)}</h2>${events.length === 1 ? `<strong>${signed(events[0].change)}</strong>` : ""}</div>
    ${events.length > 1 ? rowsHtml(events.map(({ name, change }) => [name, signed(change)])) : ""}
    <p>${required ? `按当前安排还差 <strong>${format(row.gap)}</strong>。可先调整开支或补充收入。` : `按当前安排，年末预计剩余 ${format(row.liquid)}。`}</p>
    ${breakdown.length ? `<details class="year-changes"><summary>查看本年分项</summary>${rowsHtml(breakdown.map(({ name, change }) => [name, signed(change)]))}</details>` : ""}
    ${upcoming.length ? `<details class="year-changes"><summary>查看后续影响</summary>${rowsHtml(upcoming)}</details>` : ""}
    ${reasons.length ? `<details class="year-changes"><summary>为什么会触发</summary>${rowsHtml(reasons)}<p class="muted">这些是游戏设定的触发率。</p></details>` : ""}
    ${required || familyCosts || events.some(({ change }) => change < 0) ? `<div class="event-actions">
      ${button("调整开支", "respond", "budget", "utility")}
      ${button("补充收入", "respond", "income", "utility")}
      ${familyCosts ? button("请家人分担", "respond", "family-share", "utility") : ""}
    </div>` : ""}
  </article>`;
}

function renderGoals() {
  const goals = state.route.goals;
  at("goal-list").innerHTML = goals.map((goal) => {
    const progress = goalProgress(goal, data.rows, state.opening.assets);
    const isCash = goal.kind === "cash";
    const title = goal.name || goalNames[goal.kind];
    const status = { blocked: "资金缺口，目标待结算", reached: "到期已达到", missed: "到期未达到", pending: "待到期结算" }[progress.status];
    const label = isCash ? `${short(progress.value)} / ${short(goal.amount)} · ${status}` : status;
    const ratio = isCash ? Math.max(0, Math.min(1, progress.value / goal.amount)) : Number(progress.reached);
    return `<article class="paper goal-card"><p class="goal-date">${goal.age} 岁年底</p>
      <h2>${esc(title)}</h2><p class="goal-value">${label}</p>
      <progress max="1" value="${ratio}" aria-label="${esc(title)}进度"></progress>
      ${button("编辑目标", "edit-goal", goal.id)}</article>`;
  }).join("");
  if (!goals.length) at("goal-list").innerHTML = '<p class="empty">添加一个资金、住房或退休目标。</p>';
}

function renderLedger() {
  const { rows, liquid } = data;
  if (!rows.length) {
    at("ledger-content").innerHTML = `<h2>起始资产 ${format(liquid)}</h2><p class="muted">推进一年后可以回看收支与投资损益。</p>`;
    return;
  }
  const row = rows.find(({ age }) => age === selectedAge) ?? rows.at(-1);
  const values = [
    ["年初可动用资产", format(row.starting)], ["工资", format(row.wages)],
    ["养老金", format(row.pension)], ["日常开支", format(-row.living)],
    ["租金或房屋维护", format(-row.housingCost)], ["房贷还款", format(-row.installment)],
    ["买卖房屋现金流", format(row.housingTransaction)],
  ];
  for (const event of row.eventFlows) values.push([event.name || titles[event.type], format(event.change)]);
  values.push(["收支结余", format(row.cashFlow)]);
  if (row.liquid === undefined) values.push(["当年资金缺口", format(row.gap)]);
  else values.push(["投资损益", format(row.investedGain)], ["年末可动用资产", format(row.liquid)], ["房贷余额", format(row.debt)], ["年末净资产", format(row.netWorth)]);
  at("ledger-content").innerHTML = `
    <div class="ledger-buttons">${selectHtml("ledgerAge", "查看年龄", rows.map(({ age }) => [age, `${age} 岁`]), row.age)}
    ${row.age < state.route.age ? button("从这一年开分支", "fork-preview", row.age, "utility") : button("回到当年", "panel", "timeline", "utility")}</div>`
    + rowsHtml(values)
    + (row.changes.length ? `<p class="muted">当年安排 · ${row.changes.map((action) => esc(describe(action))).join("；")}</p>` : "")
    + (row.skipped.length ? '<p class="muted">有住房决定因当时的持有状态而未执行。</p>' : "");
}

function renderRisk() {
  const result = stressSandbox(state);
  const branch = state.branches.find((candidate) => candidate.id === comparison) ?? state.branches.at(-1);
  const tested = branch ? stressSandbox(state, branch) : null;
  const summary = (route, values) => `<article class="paper"><h2>${esc(route.title)}</h2>
    <p class="risk-count">${values.passed} / ${values.trials}</p><p class="risk-summary">条假设情景撑过规划期</p>
    ${rowsHtml([["撑过至少九成情景所需起始本金", format(values.required)], ["距该门槛还差", format(Math.max(0, values.required - state.opening.assets))]])}
    <p class="muted">${values.earliest === null ? "这批情景均可结算到终点。" : `最早在 ${values.earliest} 岁出现缺口。`}</p></article>`;
  let recorded = "";
  if (branch) {
    const otherRows = sandboxView({ ...state, route: branch }).rows;
    const matched = data.rows.findLast((row) => row.liquid !== undefined && otherRows.some((other) => other.age === row.age && other.liquid !== undefined));
    if (matched) {
      const other = otherRows.find((row) => row.age === matched.age);
      recorded = `<article class="paper recorded-comparison"><h2>${matched.age} 岁年末可动用资产</h2>
        ${rowsHtml([[state.route.title, format(matched.liquid)], [branch.title, format(other.liquid)], ["当前路线相差", signed(matched.liquid - other.liquid)]])}</article>`;
    }
  }
  at("risk-content").innerHTML = (tested ? selectHtml("compare", "对照路线", state.branches.map(({ id, title }) => [id, title]), branch.id) : "")
    + recorded + `<div class="risk-layout">${summary(state.route, result)}${tested ? summary(branch, tested) : ""}</div>
      <p class="muted risk-foot">人民币假设情景。两条路线从同一起点复跑，共用同一批市场与人生事件种子。</p>`;
}

function show(panel, { top = false, focus = false } = {}) {
  if (!panels.includes(panel)) return;
  const changed = panel !== current;
  if (changed) panelScroll.set(current, window.scrollY);
  current = panel;
  panels.forEach((id) => { at(id).hidden = id !== panel; });
  document.querySelectorAll(".app-nav button").forEach((tab) => {
    if (tab.dataset.panel === panel) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  });
  if (panel === "timeline") renderTimeline();
  if (panel === "goals") renderGoals();
  if (panel === "ledger") renderLedger();
  if (panel === "risk") renderRisk();
  if (top || changed) window.scrollTo(0, top ? 0 : panelScroll.get(panel) ?? 0);
  if (focus && (changed || top)) at(panel === "timeline" ? "current-age" : `${panel}-title`).focus({ preventScroll: true });
}

function update(next, panel = current, message = "", top = false) {
  const { route } = next;
  if (top || route.age !== state.route.age || next.opening !== state.opening) browsingAge = undefined;
  const legacyPending = !route.pendingSettlement && (route.pendingEvent || route.revealed === route.age);
  state = legacyPending ? revealSandbox(next) : next;
  save();
  data = sandboxView(state);
  at("route-caption").textContent = state.route.title;
  at("year-feedback").textContent = canSave ? message : "浏览器存档不可用";
  show(panel, { top, focus: top });
  if (top) panelScroll.clear();
}

function openSheet(title, content) {
  at("sheet-title").textContent = title;
  at("sheet-content").innerHTML = content;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  at("sheet-title").focus({ preventScroll: true });
}

function showSheet(kind) {
  const { route, opening, branches } = state;
  if (kind === "routes") {
    const entry = (item) => `<span><strong>${esc(item.title)}</strong><small>${item.age > opening.end ? "已走完" : `走到 ${item.age} 岁`}${item.pendingSettlement || item.pendingEvent || item.revealed === item.age ? " · 待结算" : ""}</small></span>`;
    openSheet("路线存档", `<p class="muted sheet-note">${canSave ? "进度自动保存在此浏览器。" : "浏览器存档不可用。"}</p>
      <div class="route-card current-route">${entry(route)}<small>当前</small></div>
      ${branches.toReversed().map((other) => `<button class="route-card" type="button" data-route="${other.id}">${entry(other)}<span aria-hidden="true">↗</span></button>`).join("")}
      <div class="sheet-actions">${branches.length ? button("比较路线", "panel", "risk", "utility") : ""}
        ${button("开局设定", "dialog", "opening", "utility")}<a href="./story.html">课堂示例 ↗</a></div>`);
  }
  if (kind === "years") {
    const ages = Array.from({ length: opening.end - opening.age + 1 }, (_, index) => {
      const age = opening.age + index;
      const status = age < route.age ? "已结算" : age === route.age ? "当前" : "未来";
      return [age, `${age} 岁 · ${status}`];
    });
    openSheet("选年份", selectHtml("pickAge", "年龄", ages, browsingAge ?? Math.min(opening.end, route.age))
      + button("查看这一年", "open-year", "yes", "primary sheet-primary"));
  }
  if (kind === "assets") {
    const { balances, latest, liquid } = data;
    openSheet("资产明细", rowsHtml([
      ["可动用资产", format(liquid)], ["现金", format(balances.cash)], ["股票", format(balances.stock)],
      ["债券", format(balances.bond)], ["房产", format(latest?.home ?? 0)], ["房贷余额", format(latest?.debt ?? 0)],
      ["净资产", format(latest?.netWorth ?? liquid)],
    ]));
  }
}

function openEditor(kind, item = null, preset = "", year = null, response = false) {
  const { route, opening } = state;
  if (sheet.open) sheet.close();
  editor = { kind, item, response };
  at("editor-error").textContent = "";
  at("editor-remove").hidden = !item;
  const fields = at("editor-fields");
  const note = at("editor-note");
  const action = at("editor-action");
  if (kind === "opening") {
    at("editor-title").textContent = "开局设定";
    note.textContent = "使用这组条件开一局。当前开局下的路线会被替换。";
    action.textContent = "用这些设定开局";
    const profile = opening.eventProfile ?? defaultEventProfile;
    const mode = opening.eventProfile ? (profile.random ? "context" : "manual") : opening.expandedEvents ? "expanded" : "basic";
    fields.innerHTML = pairs(numberField("age", "起始年龄", opening.age, 18, 80, 1), numberField("end", "规划终点", opening.end, 19, 110, 1))
      + pairs(amountField("assets", "起始可动用资产", opening.assets), amountField("salary", "税后年收入", opening.salary))
      + pairs(amountField("living", "日常年开支", opening.living), amountField("rent", "年租金", opening.rent))
      + pairs(numberField("pensionAge", "开始领取养老金年龄", opening.pensionAge, 18, 110, 1), amountField("pension", "年养老金", opening.pension))
      + selectHtml("eventMode", "人生事件", [["context", "按开局随机触发"], ["manual", "只用手动安排"],
        ["basic", "原试玩剧本"], ["expanded", "原疾病与照护剧本"]], mode)
      + `<div id="event-profile" ${mode === "context" ? "" : "hidden"}>${pairs(
        selectHtml("eventWork", "设定中的工作收入", [["stable", "较稳定"], ["variable", "较不稳定"]], profile.work),
        selectHtml("eventCare", "设定中的家庭照护", [["possible", "可能需要照护家人"], ["none", "不考虑这类事件"]], profile.care))}
        <p class="muted">任选一组虚构条件即可试玩，开局设置保存在这个浏览器。</p></div>`;
  } else if (kind === "decision") {
    const type = item?.type ?? (preset || "budget");
    at("editor-title").textContent = type === "life" ? (item ? "编辑人生事件" : "安排人生事件") : (item ? "编辑决定" : "安排决定");
    note.textContent = response ? "保存后可以查看预计差额，再结算当年。" : "";
    action.textContent = "保存决定";
    const age = item?.age ?? year ?? route.age;
    fields.innerHTML = pairs(numberField("age", "执行年龄", age, route.age, response ? route.age : opening.end, 1), selectHtml("kind", "决定类型", actionTypes.map((id) => [id, titles[id]]), type))
      + '<div id="detail-fields"></div>';
    decisionFields(type, item);
  } else {
    const type = item?.kind ?? "cash";
    at("editor-title").textContent = item ? "编辑目标" : "添加目标";
    note.textContent = "";
    action.textContent = "保存目标";
    fields.innerHTML = textField("name", "目标名称", item?.name, "例如 留一笔学费")
      + pairs(numberField("age", "截止年龄", item?.age ?? Math.min(opening.end, route.age + 5), opening.age, opening.end, 1),
        selectHtml("kind", "目标类型", goalTypes.map((id) => [id, goalNames[id]]), type))
      + '<div id="detail-fields"></div>';
    goalFields(type, item);
  }
  dialog.showModal();
  dialog.scrollTop = 0;
  at("editor-title").focus({ preventScroll: true });
}

function decisionFields(type, item) {
  const previous = item?.type === type ? item : null;
  const { opening } = state;
  const fields = {
    life: () => lifeFields(previous),
    buy: () => pairs(amountField("price", "房屋总价", previous?.price ?? 2_500_000), amountField("down", "首付", previous?.down ?? 950_000))
      + pairs(numberField("term", "还款年数", previous?.term ?? 15, 1, 50, 1), numberField("rate", "年利率（%）", (previous?.rate ?? 0.0275) * 100, 0, 30))
      + amountField("maintenance", "年度维护", previous?.maintenance ?? 10_000),
    sell: () => amountField("amount", "预计成交价", previous?.amount ?? 2_500_000),
    budget: () => pairs(amountField("living", "日常年开支", previous?.living ?? opening.living), amountField("rent", "年租金", previous?.rent ?? opening.rent)),
    work: () => textField("name", "备注", previous?.name, "例如 转岗或暂停工作") + amountField("amount", "新税后年收入", previous?.amount ?? opening.salary),
    allocation: () => '<div class="preset-row">'
      + [["稳健", "15,45"], ["均衡", "45,35"], ["偏股票", "75,20"]].map(([label, value]) => button(label, "weights", value, "utility")).join("")
      + '</div>' + pairs(numberField("stock", "股票比例（%）", Math.round((previous?.stock ?? opening.stock) * 100), 0, 100, 1),
        numberField("bond", "债券比例（%）", Math.round((previous?.bond ?? opening.bond) * 100), 0, 100, 1))
      + '<p class="muted">其余比例留作现金。</p>',
    retire: () => '<p class="muted">当年停止领工资，达到预设年龄后领取养老金。</p>',
    expense: () => textField("name", "这笔支出的用途", previous?.name, "例如 进修")
      + pairs(amountField("amount", "每年支出", previous?.amount ?? 100_000), numberField("years", "持续年数", previous?.years ?? 1, 1, 30, 1)),
    income: () => textField("name", "这笔收入的来源", previous?.name, "例如 额外项目")
      + pairs(amountField("amount", "每年收入", previous?.amount ?? 100_000), numberField("years", "持续年数", previous?.years ?? 1, 1, 30, 1)),
  };
  at("detail-fields").innerHTML = fields[type]();
}

function lifeFields(item) {
  const event = item ?? lifeEventFromTemplate("family-illness");
  const categories = Object.entries(lifeEventTemplates).map(([kind, { name }]) => [kind, name]);
  return selectHtml("lifeKind", "事件类型", categories, event.kind)
    + textField("lifeName", "事件名称", event.name, "例如 父亲住院")
    + `<div id="life-details">${lifeDetails(event)}</div>`;
}

function lifeDetails(event) {
  const division = event.division ?? { pool: 0, held: 0, share: 0.5, years: 1 };
  const property = event.kind === "divorce" ? `<details class="year-changes" open>
    <summary>按比例结算财产</summary>
    <p class="muted">填双方约定可分割的净额（先扣共同债务），以及其中已计入本路线资产的金额。不填可按原收支结算。</p>
    ${pairs(amountField("divisionPool", "可分割净资产", division.pool), amountField("divisionHeld", "其中已计入本路线的净资产", division.held))}
    ${pairs(numberField("divisionShare", "本路线分得（%）", division.share * 100, 0, 100),
      numberField("divisionYears", "从离婚当年起分几年结清", division.years, 1, 20, 1))}
    <p class="muted" id="division-preview" aria-live="polite">${divisionDescription(division)}</p>
  </details>` : "";
  const open = event.kind === "custom" || (editor.item && event.kind !== "divorce");
  return property + `<details class="year-changes" ${open ? "open" : ""}>
    <summary>查看或修改收支影响</summary>
    <p class="muted">示例金额可改，延后 0 年表示从事件当年开始。</p>
    <div id="life-effects">${event.effects.map(lifeEffectFields).join("")}</div>
    ${button("＋ 添加收支影响", "add-life-effect", "yes", "utility")}</details>`;
}

function readDivision() {
  const fields = form.elements;
  const yuan = (field) => Math.round(Number(field.value) * 1_000_000) / 100;
  return { pool: yuan(fields.divisionPool), held: yuan(fields.divisionHeld),
    share: Number(fields.divisionShare.value) / 100, years: Number(fields.divisionYears.value) };
}

function divisionDescription(division) {
  if (!validPropertyDivision(division)) return "请检查金额和比例。已计入本路线的净资产不能超过可分割总额。";
  if (!division.pool) return "填入金额后显示需要收付的现金差额。";
  const change = propertyDivisionAdjustment(division);
  if (!change) return "按目前分配比例，无需补付或收取现金。";
  return `本路线共${change > 0 ? "收到" : "支付"} ${format(Math.abs(change))}，从离婚当年起分 ${division.years} 年结清。`;
}

function lifeEffectFields(effect) {
  const isWageLoss = effect.type === "wage-loss";
  const displayed = Number((isWageLoss ? effect.amount * 100 : effect.amount / 10_000).toFixed(8));
  const options = Object.entries(lifeEffectTypes).map(([type, label]) =>
    `<option value="${type}" ${type === effect.type ? "selected" : ""}>${label}</option>`).join("");
  return `<div class="life-effect" data-life-effect>
    ${textField("effectName", "这一项是什么", effect.name, "例如 每年护理费用")}
    ${pairs(`<label>影响类型<select name="effectType">${options}</select></label>`,
      `<label><span data-effect-unit>${isWageLoss ? "工资减少（%）" : "每年金额（万元）"}</span>
        <input type="number" name="effectAmount" value="${displayed}" min="0" max="${isWageLoss ? 100 : 100000}" step="any" inputmode="decimal" required>
      </label>`)}
    ${pairs(numberField("effectOffset", "延后几年开始", effect.offset, 0, 100, 1), numberField("effectYears", "持续年数", effect.years, 1, 100, 1))}
    <div class="life-effect-actions"><label><input type="checkbox" name="effectUntilDivorce" ${effect.untilDivorce ? "checked" : ""}>离婚当年起停止</label>
      ${button("移除此项", "remove-life-effect", "yes")}</div>
  </div>`;
}

function readLifeEffects() {
  return Array.from(form.querySelectorAll("[data-life-effect]"), (field) => {
    const input = (name) => field.querySelector(`[name="${name}"]`);
    const type = input("effectType").value;
    const displayed = Number(input("effectAmount").value);
    return { name: input("effectName").value.trim(), type,
      amount: type === "wage-loss" ? displayed / 100 : Math.round(displayed * 1_000_000) / 100,
      years: Number(input("effectYears").value), offset: Number(input("effectOffset").value),
      ...(input("effectUntilDivorce").checked ? { untilDivorce: true } : {}),
    };
  });
}

function goalFields(type, item) {
  at("detail-fields").innerHTML = type === "cash" ? numberField("amount", "需要的资金（万元）", (item?.amount ?? 800_000) / 10_000, 0.01) : "";
}

const nextId = (items) => Math.max(0, ...items.map(({ id }) => id)) + 1;
const upsert = (items, next) => items.some(({ id }) => id === next.id)
  ? items.map((item) => item.id === next.id ? next : item) : [...items, next];
const error = (message) => { at("editor-error").textContent = message; };

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(form);
  const get = (name) => fields.get(name);
  const int = (name) => Number(get(name));
  const amount = (name) => Math.round(int(name) * 1_000_000) / 100;
  const { route, opening } = state;
  if (editor.kind === "opening") {
    if (int("age") >= int("end")) return error("规划终点应晚于起始年龄。");
    dialog.close();
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const mode = get("eventMode");
    selectedAge = undefined;
    update(newSandbox({
      ...openingDefaults, age: int("age"), end: int("end"), assets: amount("assets"),
      salary: amount("salary"), living: amount("living"), rent: amount("rent"),
      pension: amount("pension"), pensionAge: int("pensionAge"),
      ...(mode === "expanded" ? { expandedEvents: true } : {}),
      ...(["context", "manual"].includes(mode) ? { eventProfile: {
        random: mode === "context", work: get("eventWork"), care: get("eventCare"),
      } } : {}),
    }, seed), "timeline", "", true);
    return;
  }
  if (editor.kind === "goal") {
    const kind = get("kind");
    const goal = { id: editor.item?.id ?? nextId(route.goals), kind, name: get("name").trim(), age: int("age") };
    if (kind === "cash") goal.amount = amount("amount");
    dialog.close();
    update({ ...state, route: { ...route, goals: upsert(route.goals, goal) } }, "goals");
    return;
  }
  const type = get("kind");
  const written = { id: editor.item?.id ?? nextId(route.actions), age: int("age"), type };
  if (type === "life") {
    Object.assign(written, { kind: get("lifeKind"), name: get("lifeName").trim(), effects: readLifeEffects() });
    if (written.kind === "divorce") {
      const division = readDivision();
      if (!validPropertyDivision(division)) return error(divisionDescription(division));
      if (division.pool) {
        if (written.effects.some(({ name, amount }) => name === "财产分割净支付" && amount > 0)) {
          at("life-effects").closest("details").open = true;
          return error("请移除原来手填的财产分割净支付，再用按比例结算，以免同一笔账算两次。");
        }
        written.division = division;
      }
    }
    if (!validLifeEvent(written, route.age, opening.end)) return error("请为事件和每项收支填名称，并检查开始年龄、金额和持续年数。");
  }
  if (["expense", "income", "work", "sell"].includes(type)) {
    written.amount = amount("amount");
    written.name = get("name")?.trim() || "";
  }
  if (type === "expense" || type === "income") written.years = int("years");
  if (type === "buy") {
    Object.assign(written, { price: amount("price"), down: amount("down"), maintenance: amount("maintenance"), rate: int("rate") / 100, term: int("term") });
    if (written.price <= 0 || written.down > written.price) return error("房价须大于零，首付不能超过房价。");
  }
  if (type === "allocation") {
    Object.assign(written, { stock: int("stock") / 100, bond: int("bond") / 100 });
    if (int("stock") + int("bond") > 100) return error("股票与债券比例合计不能超过 100%。");
  }
  if (type === "budget") Object.assign(written, { living: amount("living"), rent: amount("rent") });
  if (written.age < route.age || written.age > opening.end) return error("请选择尚未结算的年龄。");
  dialog.close();
  update({ ...state, route: { ...route, actions: upsert(route.actions, written) } }, current,
    `已安排 ${written.age} 岁 · ${written.name || titles[type]}。`);
  if (editor.response) document.querySelector("#advance-dock .dock-main")?.focus({ preventScroll: true });
});

function applyAdvance(next) {
  if (next === state) return;
  selectedAge = undefined;
  update(next);
  document.querySelector("#advance-dock .dock-main")?.focus({ preventScroll: true });
}

function respond(type) {
  const { route, opening } = state;
  const proposed = previewSandboxSettlement(state)?.row;
  const familyShare = type === "family-share";
  if (familyShare) type = "income";
  const shareName = "家人分担医疗与照护费";
  const existing = route.actions.findLast((action) => action.age === route.age && action.type === type
    && (type === "budget" || (familyShare && action.name === shareName)));
  openEditor("decision", existing, type, route.age, true);
  if (type === "budget" && !existing) {
    form.elements.living.value = (proposed?.living ?? opening.living) / 10_000;
    const lastBudget = route.actions.filter((action) => action.type === "budget" && action.age < route.age)
      .toSorted((a, b) => a.age - b.age).at(-1);
    form.elements.rent.value = (lastBudget?.rent ?? opening.rent) / 10_000;
  }
  if (type === "income" && !existing) {
    let suggested = proposed?.gap ?? 0;
    if (familyShare) {
      const ids = new Set(proposed?.eventTriggers.filter(({ kind }) => kind === "family-illness").map(({ eventId }) => eventId));
      const directCost = proposed?.eventFlows.reduce((sum, item) =>
        ids.has(item.eventId) && item.type === "expense" ? sum - item.change : sum, 0) ?? 0;
      suggested = directCost / 2;
      form.elements.name.value = shareName;
      at("editor-note").textContent = "示例按当年医疗与照护费用的一半分担。金额和持续时间可改，保存后可先看差额。";
    }
    form.elements.amount.value = Math.ceil(suggested * 100) / 1_000_000;
  }
}

document.addEventListener("click", (event) => {
  const clicked = event.target.closest("button");
  if (!clicked) return;
  const props = clicked.dataset;
  if (props.panel) {
    if (sheet.open) sheet.close();
    if (props.panel !== current) show(props.panel, { focus: true });
  }
  if (props.advance) applyAdvance(revealSandbox(state, Number(props.advance)));
  if (props.settleEvent) applyAdvance(settleSandboxYear(state));
  if (props.dialog) {
    if (["routes", "years", "assets"].includes(props.dialog)) showSheet(props.dialog);
    else openEditor(props.dialog);
  }
  if (props.step) routeMap.selectAge(Number(at("map-range").value) + Number(props.step));
  if (props.browseAge) {
    routeMap.selectAge(Number(props.browseAge));
    at("peek-title")?.focus({ preventScroll: true });
  }
  if (props.backNow) {
    routeMap.selectAge(Math.min(state.opening.end, state.route.age));
    at("map-range").focus({ preventScroll: true });
  }
  if (props.openYear) {
    const year = Number(at("field-pickAge").value);
    sheet.close();
    routeMap.selectAge(year);
    (at("peek-title") ?? at("map-range")).focus({ preventScroll: true });
  }
  if (props.quickBuy) openEditor("decision", null, "buy", Number(props.quickBuy));
  if (props.planLife) openEditor("decision", null, "life", Number(props.planLife));
  if (props.addLifeEffect) {
    const list = at("life-effects");
    list.insertAdjacentHTML("beforeend", lifeEffectFields({ name: "", type: "expense", amount: 0, offset: 0, years: 1 }));
    list.lastElementChild.querySelector("input").focus();
  }
  if (props.removeLifeEffect) {
    clicked.closest("[data-life-effect]").remove();
    form.querySelector("[data-add-life-effect]").focus({ preventScroll: true });
  }
  if (props.decisionYear) openEditor("decision", null, "", Number(props.decisionYear));
  if (props.ledgerYear) {
    if (sheet.open) sheet.close();
    selectedAge = Number(props.ledgerYear);
    show("ledger", { top: true, focus: true });
  }
  if (props.respond) respond(props.respond);
  if (props.editAction) openEditor("decision", state.route.actions.find(({ id }) => id === Number(props.editAction)));
  if (props.editGoal) openEditor("goal", state.route.goals.find(({ id }) => id === Number(props.editGoal)));
  if (props.route) {
    sheet.close();
    selectedAge = undefined;
    update(selectSandboxRoute(state, Number(props.route)), "timeline", "", true);
  }
  if (props.forkPreview) {
    const age = Number(props.forkPreview);
    openSheet(`从 ${age} 岁开分支`, `<p class="muted sheet-note">回到 ${age} 岁年初，复制目标和安排。原路线保留在路线存档里。</p>
      ${button("创建分支", "fork", age, "primary sheet-primary")}`);
  }
  if (props.fork) {
    sheet.close();
    selectedAge = undefined;
    update(forkSandbox(state, Number(props.fork)), "timeline", "已创建分支，原路线可在右上角切回。", true);
  }
  if (Object.hasOwn(props, "close")) clicked.closest("dialog").close();
  if (props.weights) {
    const [stock, bond] = props.weights.split(",");
    form.elements.stock.value = stock;
    form.elements.bond.value = bond;
  }
});

document.addEventListener("change", (event) => {
  const { id, value } = event.target;
  if (id === "field-ledgerAge") {
    selectedAge = Number(value);
    renderLedger();
    at(id).focus({ preventScroll: true });
  }
  if (id === "field-compare") {
    comparison = Number(value);
    renderRisk();
    at(id).focus({ preventScroll: true });
  }
  if (id === "field-kind") {
    at("editor-error").textContent = "";
    if (editor.kind === "decision") decisionFields(value, editor.item);
    if (editor.kind === "goal") goalFields(value, editor.item);
  }
  if (id === "field-lifeKind") {
    const event = lifeEventFromTemplate(value);
    form.elements.lifeName.value = event.name;
    at("life-details").innerHTML = lifeDetails(event);
    at("editor-error").textContent = "";
  }
  if (id === "field-eventMode") at("event-profile").hidden = value !== "context";
  if (event.target.name === "effectType") {
    const field = event.target.closest("[data-life-effect]");
    const isWageLoss = value === "wage-loss";
    field.querySelector("[data-effect-unit]").textContent = isWageLoss ? "工资减少（%）" : "每年金额（万元）";
    const amount = field.querySelector('[name="effectAmount"]');
    const max = isWageLoss ? "100" : "100000";
    if (amount.max !== max) amount.value = "0";
    amount.max = max;
  }
});

form.addEventListener("input", ({ target }) => {
  if (target.name?.startsWith("division")) at("division-preview").textContent = divisionDescription(readDivision());
});

at("editor-remove").addEventListener("click", () => {
  const branch = editor.kind === "goal" ? "goals" : "actions";
  dialog.close();
  update({ ...state, route: { ...state.route, [branch]: state.route[branch].filter(({ id }) => id !== editor.item.id) } });
});

update(state);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(console.warn);
