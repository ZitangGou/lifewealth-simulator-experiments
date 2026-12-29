import {
  assessSandbox, forkSandbox, goalProgress, newSandbox, openingDefaults, previewSandboxSettlement,
  sandboxView, settleSandboxYear, stressSandbox,
} from "./sandbox.mjs";
import { defaultEventProfile, lifeEventFromTemplate, propertyDivisionAdjustment, validLifeEvent } from "./life-events.mjs";
import { createUsdScenarios } from "./market.mjs";
import { listOpeningPresets, deriveOpeningPreset, createSandboxFromPreset } from "./opening-presets.mjs";
import { confirmEventDraft, eventContext, previewEventDraft, ruleEventDraft } from "./event-drafts.mjs";

const types = { expense: "Expense", income: "Income", life: "Life event", buy: "Buy a home", sell: "Sell a home",
  work: "Change work income", budget: "Change living costs", allocation: "Change investments", retire: "Retire" };
const goals = { cash: "Savings target", home: "Own a home", retire: "Retirement" };
const life = { "family-illness": "Family illness", "own-illness": "Personal illness", marriage: "Marriage",
  divorce: "Divorce", childbirth: "Childbirth", "job-loss": "Job loss", custom: "Custom event" };
const effects = { expense: "Expense", income: "Income or savings", "wage-loss": "Reduction in pay (%)" };
const english = new Map(Object.entries({
  "我的路线": "Main route", "攒一笔备用金": "Build an emergency fund", "按自己的节奏退休": "Retire on your terms",
  "家庭自付医疗费": "Out-of-pocket family medical bills", "每年照护费用": "Annual care costs",
  "照护期间工资减少": "Care leave reduction in pay", "自付医疗费": "Out-of-pocket medical bills",
  "康复支出": "Recovery costs", "病假期间工资减少": "Sick leave reduction in pay",
  "婚礼及安家支出": "Wedding and setup costs", "伴侣每年分担的金额": "Annual contribution from partner",
  "共同生活新增开支": "Additional shared living expenses", "分居安置和手续费用": "Separation and legal fees",
  "财产分割净支付": "Net property settlement", "财产分割收款": "Property settlement received", "财产分割付款": "Property settlement paid",
  "产育一次支出": "Birth expenses", "婴幼儿照护": "Early childcare", "养育与教育预算": "Childcare and education",
  "育儿假工资减少": "Parental leave reduction in pay", "停工期间工资减少": "Lost wages",
  "补助或补偿": "Benefits or compensation", "额外支出": "Extra expense",
  "家里临时需要一笔钱": "Unexpected family expense", "工作停了半年": "Six-month work interruption",
  "医疗开支": "Medical expense", "一笔家庭照护支出": "Family care expense", "收到一笔额外收入": "Unexpected income",
  "收入或生活开支变化": "Change in income or living costs", "少了几个月的工资": "Lost wages",
  "住房与生活开支增加": "Higher housing and living costs", "家人分担医疗与照护费": "Family contribution toward care",
  "45 岁以下": "Under 45", "45–64 岁": "Age 45–64", "65 岁及以上": "Age 65 and older",
  "有家庭照护情景": "Family care enabled", "工作收入较不稳定": "Less stable income", "工作收入较稳定": "More stable income",
}));
for (const [kind, label] of Object.entries(life)) english.set(lifeEventFromTemplate(kind, 30).name, label);

export function translate(value) {
  return String(value ?? "").split(" · ").map((part) => english.get(part)
    ?? part.replace(/^(\d+) 岁的分支 (\d+)$/, "Age $1 · Branch $2")).join(" · ");
}

const options = (entries, current) => Object.entries(entries).map(([value, label]) =>
  `<option value="${value}" ${String(value) === String(current) ? "selected" : ""}>${label}</option>`).join("");
const select = (name, label, entries, value) => `<label>${label}<select name="${name}">${options(entries, value)}</select></label>`;
const numeric = (name, label, value, min = 0, max = 1e9, step = "0.01") =>
  `<label>${label}<input name="${name}" type="number" value="${value}" min="${min}" max="${max}" step="${step}" required></label>`;
const text = (ui, name, label, value = "") => `<label>${label}<input name="${name}" value="${ui.escape(value)}" maxlength="80"></label>`;
const pair = (...fields) => `<div class="form-pair">${fields.join("")}</div>`;
const button = (label, action) => `<button type="button" class="secondary" data-action="${action}">${label}</button>`;
const submit = (label) => `<button type="submit" class="primary">${label}</button>`;
const nextId = (entries) => Math.max(0, ...entries.map(({ id }) => id)) + 1;

function showForm(ui, title, fields, label, handle, extra = "") {
  const base = ui.getState();
  ui.openDialog(title, `<form><div class="form-grid">${fields}</div><p class="error" role="alert"></p>${submit(label)}${extra}</form>`);
  const form = ui.getDialog().querySelector("form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.dataset.busy) return;
    const fail = (message) => { form.querySelector(".error").textContent = message; };
    if (base !== ui.getState()) return fail("The route changed. Reopen this form to continue.");
    fail("");
    const fields = new FormData(form);
    form.dataset.busy = "true";
    try { await handle(fields, form, fail); }
    catch { fail("Unable to complete this action. Check the inputs and try again."); }
    finally { delete form.dataset.busy; }
  });
  return form;
}

function routeItem(state, collection, item, remove = false) {
  const entries = state.route[collection];
  const items = remove ? entries.filter(({ id }) => id !== item.id)
    : entries.some(({ id }) => id === item.id) ? entries.map((old) => old.id === item.id ? item : old) : [...entries, item];
  return { ...state, route: { ...state.route, [collection]: items } };
}

export function assumptions(ui) {
  const { opening } = ui.getState();
  ui.openDialog("Your assumptions", `
    ${ui.accountRow("Starting portfolio", opening.assets)}${ui.accountRow("Annual pay", opening.salary)}
    ${ui.accountRow("Plan ends at age", String(opening.end))}
    ${button("New opening", "opening")}${ui.hasOtherCurrency() ? button(`Open saved ${ui.currency() === "USD" ? "CNY" : "USD"} timeline`, "switch-currency") : ""}
    ${location.hash === "#timeline" && !ui.getView().done && !ui.getView().pendingSettlement ? button("Advance up to 5 years", "fast-forward") : ""}
    ${button("Your goals", "goals")}${button("Risk and comparison", "risk")}
    ${button("Your timelines", "routes")}<a class="secondary" data-action="home" href="#entry">Back to welcome</a>`);
}

const methods = { historical: "Historical rolling windows", "paired-constant": "Paired constant return",
  "block-bootstrap": "Block bootstrap" };
const pathMethods = { synthetic: "Chinese household · CNY simulated market", historical: "U.S. household · USD historical path",
  "block-bootstrap": "U.S. household · USD resampled path" };
const usdExample = { assets: 100000, salary: 60000, living: 30000, rent: 16000, pension: 24000 };
const openingLabels = { assets: "Starting portfolio", salary: "Annual take-home pay", living: "Annual living costs", rent: "Annual rent", pension: "Annual pension" };
let marketRequest;
function marketData() {
  marketRequest ??= fetch("./us-market.json").then((response) => {
    if (!response.ok) throw new Error("Market data unavailable");
    return response.json();
  }).catch((error) => { marketRequest = undefined; throw error; });
  return marketRequest;
}

export function openingForm(ui) {
  const base = ui.getState();
  const { opening } = base;
  const initialMarket = base.marketPath?.method ?? "synthetic";
  const { cities, roles } = listOpeningPresets();
  const savedPreset = initialMarket === "synthetic" && opening.preset;
  let applied = savedPreset && cities.some(({ id }) => id === savedPreset.cityId)
    && roles.some(({ id }) => id === savedPreset.roleId) ? { ...savedPreset } : null;
  let keepSavedActions = Boolean(applied);
  const isStudent = () => applied?.roleId.startsWith("student_");
  const savedSupport = base.route.actions.find((action) => action.type === "income" && action.name === "Student support");
  const savedWork = base.route.actions.find((action) => action.type === "work" && action.name === "Start working after graduation");
  const savedBudget = base.route.actions.find((action) => action.type === "budget" && action.name === "Post-graduation budget");
  const careerNames = ["studentSupport", "addCareer", "careerAge", "careerSalary", "careerLiving", "careerRent"];
  let studentEdited = false;
  const mode = opening.eventProfile ? (opening.eventProfile.random ? "random" : "manual") : opening.expandedEvents ? "expanded" : "classic";
  const newForm = showForm(ui, "New opening", `
    <p>Starting a new opening replaces the saved routes in the selected currency.</p>
    ${select("market", "Household and market", pathMethods, initialMarket)}
    <div data-cny class="opening-group">
      ${select("startingProfile", "Starting profile", { custom: "Custom", preset: "City and life stage" }, applied ? "preset" : "custom")}
      <section data-preset-picker class="opening-preset" aria-label="City and life stage">
        ${select("city", "City", Object.fromEntries(cities.map(({ id, name }) => [id, name])), applied?.cityId ?? cities[0].id)}
        ${select("role", "Life stage", Object.fromEntries(roles.map(({ id, name }) => [id, name])), applied?.roleId ?? roles[0].id)}
        <button type="button" class="secondary" data-apply-preset>Apply preset</button>
        <p class="opening-help">Applying replaces the suggested values below.</p>
      </section>
      <p data-preset-status class="opening-help" role="status"></p>
      <div data-preset-info class="opening-group">
        <p class="opening-help">Illustrative estimates based on 2024 data and planning assumptions. You can edit every value.</p>
        <details class="opening-disclosure"><summary>About these estimates</summary>
          <div class="opening-group">
            <p>City and life-stage estimates come from the course team's 2024 snapshot in FinLife 2. Individual city figures have not been independently verified.</p>
            <p>Suggested take-home pay is 85% of reference income. Rent uses 23.2% of the estimated total spending; living costs cover the remainder. Student support combines illustrative family support, grants and part-time income.</p>
            <p>Pension starts at zero until you enter an estimate. Retirement is a goal; it does not automatically schedule a retirement milestone.</p>
            <a href="https://www.stats.gov.cn/zwfwck/sjfb/202501/t20250117_1958325.html" target="_blank" rel="noopener noreferrer">NBS · Household income and spending</a>
            <a href="https://www.stats.gov.cn/sj/zxfb/202505/t20250516_1959826.html" target="_blank" rel="noopener noreferrer">NBS · Urban wages</a>
            <a href="https://m.gotohui.com/life/topic-4921" target="_blank" rel="noopener noreferrer">City compilation used by the team</a>
          </div>
        </details>
      </div>
    </div>
    <section class="opening-group" aria-labelledby="opening-start-heading">
    <h3 id="opening-start-heading">Your starting point</h3>
    ${pair(numeric("age", "Starting age", opening.age, 18, 80, 1), numeric("end", "End age", opening.end, 19, 110, 1))}
    ${numeric("assets", openingLabels.assets, opening.assets)}
    ${numeric("salary", openingLabels.salary, opening.salary)}
    <div data-student class="opening-group">
      <p class="opening-help">During study, pay is zero. Enter support separately below; change life stage to start with a salary.</p>
      ${numeric("studentSupport", "Annual student support (CNY)", savedSupport?.amount ?? 0)}
    </div>
    ${numeric("living", openingLabels.living, opening.living)}
    ${numeric("rent", openingLabels.rent, opening.rent)}
    </section>
    <details data-student class="opening-disclosure"><summary>After graduation</summary><div class="opening-group">
      <label class="opening-toggle"><span>Add post-graduation milestones</span><input type="checkbox" name="addCareer" ${savedWork || savedBudget ? "checked" : ""}></label>
      <p class="opening-help" data-career-note></p>
      <div data-career class="opening-group">
        ${numeric("careerAge", "Start working at age", savedWork?.age ?? savedBudget?.age ?? opening.age + 1, 19, 110, 1)}
        ${numeric("careerSalary", "Annual take-home pay (CNY)", savedWork?.amount ?? 0)}
        ${numeric("careerLiving", "Annual living costs (CNY)", savedBudget?.living ?? opening.living)}
        ${numeric("careerRent", "Annual rent (CNY)", savedBudget?.rent ?? opening.rent)}
      </div>
    </div></details>
    <details class="opening-disclosure"><summary>Pension & life events</summary><div class="opening-group">
      ${numeric("pension", openingLabels.pension, opening.pension)}
      ${numeric("pensionAge", "First pension age", opening.pensionAge, 18, 110, 1)}
      <div data-preset-goal class="opening-group">${numeric("retirementGoalAge", "Retirement goal age", base.route.goals.find(({ kind }) => kind === "retire")?.age ?? 60, 18, 110, 1)}
      <p class="opening-help">A planning target, separate from when your pension begins.</p></div>
      <div data-cny class="opening-group">${select("mode", "Life events", { random: "Random and planned", manual: "Planned only", classic: "Classic demo", expanded: "Classic multi-year events" }, mode)}
      <div data-event-profile class="opening-group">${select("work", "Income stability", { stable: "More stable", variable: "Less stable" }, opening.eventProfile?.work ?? defaultEventProfile.work)}
      ${select("care", "Family care", { possible: "Include care events", none: "Exclude care events" }, opening.eventProfile?.care ?? defaultEventProfile.care)}</div></div>
    </div></details>
    <div data-usd><p>Use constant-purchasing-power US dollars. Life events can be scheduled manually.</p>
    <div data-historical>${numeric("year", "Historical starting year", initialMarket === "historical" ? base.marketPath.id : 1928, 1928, 2025, 1)}</div></div>`,
  "Start new opening", async (values, form, fail) => {
    const read = (name) => Number(values.get(name));
    const failAt = (name, message) => {
      fail(message);
      const input = form.elements.namedItem(name);
      let group = input.closest("details");
      while (group) { group.open = true; group = group.parentElement.closest("details"); }
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", "opening-error");
      input.focus();
    };
    const market = values.get("market");
    const inUsd = market !== "synthetic";
    const age = read("age"), end = read("end");
    if (end <= age) return failAt("end", "End age must be after the starting age.");
    if (!inUsd && values.get("startingProfile") === "preset" && !applied) return failAt("startingProfile", "Apply a city and life stage first, or choose Custom.");
    if (!inUsd && applied) {
      if (read("retirementGoalAge") < age || read("retirementGoalAge") > end) return failAt("retirementGoalAge", "Retirement goal age must fall between the starting and end ages.");
      if (isStudent() && values.has("addCareer") && read("careerAge") <= age) return failAt("careerAge", "Start working after your starting age, or turn off post-graduation milestones.");
    }
    const profile = { random: values.get("mode") === "random", work: values.get("work"), care: values.get("care") };
    const seed = inUsd ? 42 : crypto.getRandomValues(new Uint32Array(1))[0];
    let scenario;
    if (inUsd) {
      const dataset = await marketData();
      if (!form.isConnected || !ui.getDialog().open || ui.getState() !== base) return;
      const length = end - age + 1;
      const { paths } = createUsdScenarios(dataset, { length, method: market, seed, blockSize: Math.min(5, length), trials: 1 });
      const marketPath = market === "historical" ? paths.find(({ id }) => Number(id) === read("year")) : paths[0];
      if (!marketPath) return failAt("year", "Choose an earlier starting year or shorten the plan.");
      scenario = { marketPath, externalEvents: [] };
    }
    const nextOpening = { ...openingDefaults, age, end, pensionAge: read("pensionAge"),
      ...Object.fromEntries(Object.keys(openingLabels).map((key) => [key, read(key)])),
      ...(inUsd ? { currency: "USD" } : values.get("mode") === "classic" ? {}
        : values.get("mode") === "expanded" ? { expandedEvents: true } : { eventProfile: profile }) };
    let next;
    if (!inUsd && applied) {
      const preserveStudent = keepSavedActions && !studentEdited && age === opening.age && end === opening.end;
      next = createSandboxFromPreset(applied.cityId, applied.roleId, {
        opening: { ...nextOpening, eventProfile: nextOpening.eventProfile, ...(isStudent() ? { salary: 0 } : {}) }, seed,
        retirementGoalAge: read("retirementGoalAge"),
        ...(isStudent() ? { studentSupport: read("studentSupport"),
          career: !preserveStudent && values.has("addCareer") ? { age: read("careerAge"), salary: read("careerSalary"),
            living: read("careerLiving"), rent: read("careerRent") } : null } : {}),
      });
      // Saved milestones are authoritative until the user explicitly reapplies or edits the student plan.
      if (keepSavedActions) {
        const replaced = new Set([savedSupport, savedWork, savedBudget].filter(Boolean).map(({ id }) => id));
        const retained = base.route.actions.filter((action) => !isStudent() || preserveStudent || !replaced.has(action.id));
        if (retained.some((action) => action.age < age || action.age > end
          || (action.type === "life" && !validLifeEvent(action, age, end)))) {
          return fail("Saved milestones fall outside this plan. Keep the original age range, apply a fresh preset, or choose Custom.");
        }
        const generated = isStudent() && !preserveStudent ? next.route.actions : [];
        const firstId = nextId(retained);
        next.route.actions = [...retained, ...generated.map((action, index) => ({ ...action, id: firstId + index }))];
      }
    } else next = newSandbox(nextOpening, seed, scenario);
    if (inUsd) next.route.goals[0].amount = 160000;
    ui.commit(next, "New timeline started.", { toTimeline: true });
  });
  newForm.classList.add("opening-form");
  newForm.querySelector(".error").id = "opening-error";
  function clearError() {
    newForm.querySelector(".error").textContent = "";
    for (const input of newForm.querySelectorAll('[aria-invalid="true"]')) {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
  }
  newForm.addEventListener("input", clearError);
  const commonNames = ["age", "end", "pensionAge", ...Object.keys(openingLabels)];
  const drafts = { CNY: { ...openingDefaults }, USD: { ...openingDefaults, ...usdExample } };
  let previousCurrency = initialMarket === "synthetic" ? "CNY" : "USD";
  const field = (name) => newForm.elements.namedItem(name);
  const write = (name, value) => { field(name).value = value; };
  const show = (selector, visible) => newForm.querySelectorAll(selector).forEach((element) => { element.hidden = !visible; });
  function displayProfile() {
    const cny = field("market").value === "synthetic";
    show("[data-cny]", cny);
    show("[data-preset-picker]", cny && field("startingProfile").value === "preset");
    show("[data-preset-info], [data-preset-goal]", cny && Boolean(applied));
    show("[data-student]", cny && isStudent());
    show("[data-career]", cny && isStudent() && field("addCareer").checked);
    show("[data-event-profile]", cny && ["random", "manual"].includes(field("mode").value));
    show("[data-usd]", !cny);
    show("[data-historical]", field("market").value === "historical");
    const status = newForm.querySelector("[data-preset-status]");
    status.hidden = !cny || field("startingProfile").value !== "preset";
    const pending = applied && (field("city").value !== applied.cityId || field("role").value !== applied.roleId);
    status.textContent = applied
      ? `${keepSavedActions ? "Saved profile" : "Applied"}: ${cities.find(({ id }) => id === applied.cityId).name} · ${roles.find(({ id }) => id === applied.roleId).name}. ${pending ? "New selection not applied. " : ""}${keepSavedActions ? "Saved amounts and milestones are retained." : ""}`
      : "Choose a starting point, then apply its estimates.";
    newForm.querySelector("[data-career-note]").textContent = field("addCareer").checked
      ? keepSavedActions ? "Editing this plan rebuilds its support and graduation milestones. Unedited milestones keep their saved dates and amounts."
        : "Support stops when work begins. Pay and living costs become editable Timeline milestones. A working age beyond the plan adds no graduation milestones."
      : "Student support continues through the end of the plan.";
    field("salary").readOnly = Boolean(cny && isStudent());
    if (cny && isStudent()) write("salary", 0);
    for (const control of newForm.querySelectorAll("input, select, button")) control.disabled = Boolean(control.closest("[hidden]"));
  }
  function displayMarket() {
    const market = newForm.elements.market.value;
    const currency = market === "synthetic" ? "CNY" : "USD";
    if (currency !== previousCurrency) {
      drafts[previousCurrency] = Object.fromEntries(commonNames.map((name) => [name, field(name).value]));
      for (const name of commonNames) write(name, drafts[currency][name]);
    }
    for (const [name, label] of Object.entries(openingLabels)) {
      const input = newForm.elements[name];
      input.previousSibling.textContent = `${label} (${currency})`;
    }
    previousCurrency = currency;
    displayProfile();
  }
  newForm.querySelector("[data-apply-preset]").addEventListener("click", () => {
    clearError();
    const preset = deriveOpeningPreset(field("city").value, field("role").value);
    applied = { cityId: preset.city.id, roleId: preset.role.id };
    keepSavedActions = false;
    studentEdited = false;
    for (const name of commonNames) write(name, preset.opening[name]);
    write("mode", preset.opening.eventProfile.random ? "random" : "manual");
    write("work", preset.opening.eventProfile.work);
    write("care", preset.opening.eventProfile.care);
    write("retirementGoalAge", preset.retirementGoalAge);
    write("studentSupport", preset.studentSupport ?? 0);
    field("addCareer").checked = Boolean(preset.career);
    for (const [key, name] of Object.entries({ age: "careerAge", salary: "careerSalary", living: "careerLiving", rent: "careerRent" })) {
      write(name, preset.career?.[key] ?? (key === "age" ? preset.opening.age + 1 : 0));
    }
    displayProfile();
  });
  field("startingProfile").addEventListener("change", () => {
    if (field("startingProfile").value === "custom") {
      applied = null;
      keepSavedActions = false;
      careerNames.forEach((name) => { if (name === "addCareer") field(name).checked = false; else write(name, ""); });
    }
    displayProfile();
  });
  for (const name of ["city", "role", "addCareer", "mode"]) field(name).addEventListener("change", displayProfile);
  for (const name of careerNames) field(name).addEventListener("input", () => { studentEdited = true; });
  newForm.addEventListener("invalid", (event) => {
    // Reveal collapsed groups before native validation tries to focus their input.
    for (let parent = event.target.parentElement; parent && parent !== newForm; parent = parent.parentElement) {
      if (parent.tagName === "DETAILS") parent.open = true;
    }
  }, true);
  displayMarket();
  newForm.elements.market.addEventListener("change", displayMarket);
}

export function addMilestone(ui) {
  if (ui.getView().done) return planAge(ui);
  editMilestone(ui, undefined, {}, true);
}

function effectFields(ui, effect) {
  return `<div data-effect class="year-breakdown">
    ${text(ui, "effectName", "Effect name", translate(effect.name))}
    ${pair(select("effectType", "Effect type", effects, effect.type), numeric("effectAmount",
      "Amount or pay reduction (%)", effect.type === "wage-loss" ? effect.amount * 100 : effect.amount))}
    ${pair(numeric("offset", "Years after event", effect.offset, 0, 100, 1), numeric("years", "Duration (years)", effect.years, 1, 100, 1))}
    ${select("untilDivorce", "Stop at divorce", { no: "No", yes: "Yes" }, effect.untilDivorce ? "yes" : "no")}
    <button type="button" class="text-button" data-remove-effect>Remove effect</button>
  </div>`;
}

export function editMilestone(ui, id, preset = {}, showAlternatives = false) {
  const base = ui.getState();
  const { route, opening } = base;
  const item = route.actions.find((action) => action.id === id);
  if (item && item.age < route.age) return ledgerDetail(ui, item.age);
  if (route.age > opening.end) return planAge(ui);
  const value = { ...preset, ...item };
  const response = preset.response === true;
  const form = showForm(ui, item ? "Edit milestone" : "Add milestone", `
    ${pair(numeric("age", "Age", value.age ?? route.age, route.age, response ? route.age : opening.end, 1),
      select("type", "Decision", types, value.type ?? "expense"))}
    <div data-decision class="form-grid"></div>`, item ? "Save milestone" : "Add milestone", (values, fields, fail) => {
    const read = (name) => Number(values.get(name));
    const type = values.get("type");
    const written = { id: item?.id ?? nextId(route.actions), age: read("age"), type };
    if (fields.elements.name) written.name = values.get("name").trim();
    if (["expense", "income", "work", "sell"].includes(type)) written.amount = read("amount");
    if (type === "expense" || type === "income") written.years = read("duration");
    if (type === "budget") Object.assign(written, { living: read("living"), rent: read("rent") });
    if (type === "buy") {
      Object.assign(written, { price: read("price"), down: read("down"), maintenance: read("maintenance"), rate: read("rate") / 100, term: read("term") });
      if (written.down > written.price) return fail("The down payment cannot exceed the home price.");
    }
    if (type === "allocation") {
      Object.assign(written, { stock: read("stock") / 100, bond: read("bond") / 100 });
      if (written.stock + written.bond > 1) return fail("Stocks and bonds cannot exceed 100% in total.");
    }
    if (type === "life") {
      written.kind = values.get("kind");
      written.effects = [...fields.querySelectorAll("[data-effect]")].map((row) => {
        const get = (name) => row.querySelector(`[name="${name}"]`).value;
        const type = get("effectType");
        return { name: get("effectName").trim(), type, amount: Number(get("effectAmount")) / (type === "wage-loss" ? 100 : 1),
          years: Number(get("years")), offset: Number(get("offset")), ...(get("untilDivorce") === "yes" ? { untilDivorce: true } : {}) };
      });
      if (written.kind === "divorce" && (read("pool") || read("held"))) {
        written.division = { pool: read("pool"), held: read("held"), share: read("share") / 100, years: read("divisionYears") };
        if (written.effects.some(({ name, amount }) => amount > 0 && name === "Net property settlement")) {
          return fail("Remove the original manual property settlement before adding a calculated settlement.");
        }
      }
      if (!validLifeEvent(written, route.age, opening.end)) return fail("Check the event name, effect amounts, durations and property split.");
    }
    ui.commit(routeItem(base, "actions", written), "Milestone saved.", { close: !response });
    if (response) responseForm(ui, previewSandboxSettlement(ui.getState()));
  }, item ? '<button type="button" class="secondary" data-remove-item>Remove milestone</button>'
    : showAlternatives ? button("Describe cash flows", "draft") + button("Add a goal", "goal") : "");
  form.querySelector("[data-remove-item]")?.addEventListener("click", () => {
    if (ui.getState() === base) ui.commit(routeItem(base, "actions", item, true), "Milestone removed.");
  });

  const content = form.querySelector("[data-decision]");
  const amount = (name, label, amount, min = 0) => numeric(name, `${label} (${ui.currency()})`, amount, min);
  const nameField = (info) => text(ui, "name", "Milestone name", translate(info.name));
  function lifeDetails(event) {
    const info = event ?? lifeEventFromTemplate(form.elements.kind.value, Number(form.elements.age.value));
    form.elements.name.value = translate(info.name);
    const split = info.division ?? { pool: 0, held: 0, share: 0.5, years: 1 };
    content.querySelector("[data-life-details]").innerHTML = `
      ${info.kind === "divorce" ? `<details open><summary>Property division</summary>
      ${pair(amount("pool", "Divisible net assets", split.pool), amount("held", "Already counted in your route", split.held))}
      ${pair(numeric("share", "Your share (%)", split.share * 100, 0, 100), numeric("divisionYears", "Settlement years", split.years, 1, 20, 1))}
      <p data-settlement></p></details>` : ""}
      <details ${info.kind === "custom" || item ? "open" : ""}><summary>Cash flow and pay effects</summary>
      <div data-effects>${info.effects.map((effect) => effectFields(ui, effect)).join("")}</div>
      <button type="button" class="text-button" data-add-effect>Add effect</button></details>`;
    showDivision();
  }
  function showDivision() {
    const result = content.querySelector("[data-settlement]");
    if (!result) return;
    const get = (name) => Number(form.elements[name].value);
    const pool = get("pool"), held = get("held");
    const change = propertyDivisionAdjustment({ pool, held, share: get("share") / 100 });
    result.textContent = held > pool ? "Already counted assets cannot exceed the divisible total."
      : change ? `Your route ${change > 0 ? "receives" : "pays"} ${ui.money(Math.abs(change))} over ${get("divisionYears")} year(s).`
        : "No cash adjustment.";
  }
  function showFields() {
    const type = form.elements.type.value;
    const saved = value.type === type ? value : {};
    const usd = ui.currency() === "USD";
    const byType = {
      expense: () => nameField(saved) + pair(amount("amount", "Annual expense", saved.amount ?? 0), numeric("duration", "Years", saved.years ?? 1, 1, 100, 1)),
      income: () => nameField(saved) + pair(amount("amount", "Annual income", saved.amount ?? 0), numeric("duration", "Years", saved.years ?? 1, 1, 100, 1)),
      work: () => nameField(saved) + amount("amount", "Annual take-home pay", saved.amount ?? opening.salary),
      sell: () => nameField(saved) + amount("amount", "Sale price", saved.amount ?? (usd ? 400000 : 2500000)),
      budget: () => pair(amount("living", "Annual living costs", saved.living ?? opening.living), amount("rent", "Annual rent", saved.rent ?? opening.rent)),
      buy: () => pair(amount("price", "Home price", saved.price ?? (usd ? 400000 : 2500000), 1), amount("down", "Down payment", saved.down ?? (usd ? 80000 : 950000)))
        + pair(numeric("rate", "Mortgage interest (%)", (saved.rate ?? 0.0275) * 100, 0, 30), numeric("term", "Mortgage years", saved.term ?? 15, 1, 50, 1))
        + amount("maintenance", "Annual maintenance", saved.maintenance ?? (usd ? 3000 : 10000)),
      allocation: () => pair(numeric("stock", "Stocks (%)", (saved.stock ?? opening.stock) * 100, 0, 100), numeric("bond", "Bonds (%)", (saved.bond ?? opening.bond) * 100, 0, 100)) + "<p>The rest is held in cash.</p>",
      retire: () => "<p>Pay stops this year. Pension payments follow your opening assumptions.</p>",
      life: () => select("kind", "Event type", life, saved.kind ?? "family-illness") + nameField(saved) + "<div data-life-details></div>",
    };
    content.innerHTML = byType[type]();
    if (type === "life") lifeDetails(saved.effects ? saved : null);
  }
  form.addEventListener("change", ({ target }) => {
    if (target.name === "type") showFields();
    if (target.name === "kind") lifeDetails(null);
  });
  form.addEventListener("input", ({ target }) => {
    if (["pool", "held", "share", "divisionYears"].includes(target.name)) showDivision();
  });
  content.addEventListener("click", ({ target }) => {
    if (target.closest("[data-add-effect]")) {
      content.querySelector("[data-effects]").insertAdjacentHTML("beforeend", effectFields(ui, { name: "", type: "expense", amount: 0, offset: 0, years: 1 }));
    }
    if (target.closest("[data-remove-effect]")) target.closest("[data-effect]").remove();
  });
  showFields();
}

export function goalList(ui) {
  const base = ui.getState();
  ui.openDialog("Your goals", `${base.route.goals.map((goal) => {
    const { status, value } = goalProgress(goal, ui.getView().rows, base.opening.assets);
    const progress = goal.kind === "cash" ? ` · ${ui.money(value)} / ${ui.money(goal.amount)}` : "";
    return `<button type="button" class="route-card" data-goal="${goal.id}"><span class="route-copy"><strong>${ui.escape(translate(goal.name) || goals[goal.kind])}</strong><small>Age ${goal.age} · ${status}${progress}</small></span></button>`;
  }).join("")}${button("Add a goal", "goal")}`);
  ui.getDialog().querySelectorAll("[data-goal]").forEach((control) => {
    control.onclick = () => editGoal(ui, Number(control.dataset.goal));
  });
}

export function editGoal(ui, id) {
  const base = ui.getState();
  const { route, opening } = base;
  const goal = route.goals.find((entry) => entry.id === id);
  const form = showForm(ui, goal ? "Edit goal" : "Add goal", `
    ${text(ui, "name", "Goal name", translate(goal?.name))}
    ${pair(select("kind", "Goal type", goals, goal?.kind ?? "cash"),
      numeric("age", "Deadline age", goal?.age ?? Math.min(route.age + 5, opening.end), opening.age, opening.end, 1))}
    <div data-goal-amount>${numeric("amount", `Target amount (${ui.currency()})`, goal?.amount ?? (ui.currency() === "USD" ? 160000 : 800000), 0.01)}</div>`,
  "Save goal", (values) => {
    const kind = values.get("kind");
    const item = { id: goal?.id ?? nextId(route.goals), name: values.get("name").trim(), kind, age: Number(values.get("age")),
      ...(kind === "cash" ? { amount: Number(values.get("amount")) } : {}) };
    ui.commit(routeItem(base, "goals", item), "Goal saved.");
  }, goal ? '<button type="button" class="secondary" data-remove-goal>Remove goal</button>' : "");
  const display = () => { form.querySelector("[data-goal-amount]").hidden = form.elements.kind.value !== "cash"; };
  form.elements.kind.addEventListener("change", display);
  form.querySelector("[data-remove-goal]")?.addEventListener("click", () => {
    if (ui.getState() === base) ui.commit(routeItem(base, "goals", goal, true), "Goal removed.");
  });
  display();
}

export function applyScenario(state, scenario) {
  const { route, opening } = state;
  if (!scenario.events.every(({ age }) => age >= route.age && age <= opening.end)) return null;
  const branch = forkSandbox(state, route.age, { includeCurrent: true });
  const existing = route.actions.filter((item) => !item.scenario || item.age < route.age);
  const firstId = nextId(route.actions);
  const factor = opening.currency === "USD" ? 1 : 5;
  const entries = scenario.events.map(({ name, age, amount }, i) => ({
    id: firstId + i, name, age, amount: Math.abs(amount) * factor, type: amount < 0 ? "expense" : "income", scenario: scenario.id,
  }));
  return { ...branch, route: { ...branch.route, title: scenario.name, actions: [...existing, ...entries] } };
}

export function routePicker(ui) {
  const { route, branches, opening } = ui.getState();
  ui.openDialog("Your timelines", `<p>Progress is saved in this browser.</p><div class="route-list">
    ${[route, ...branches.toReversed()].map((item) => `<button class="route-card" ${item === route ? 'disabled aria-pressed="true"' : `data-route="${item.id}"`}>
      ${ui.icon("branch")}<span class="route-copy"><strong>${ui.escape(translate(item.title))}</strong><small>${item.age > opening.end ? "Complete" : `Age ${item.age}`}${item.pendingSettlement ? " · Awaiting settlement" : ""}</small></span>
      <span class="route-check">${item === route ? ui.icon("check") : ""}</span></button>`).join("")}</div>${button("Branch from a year", "branch-year")}`);
}

export function planAge(ui) {
  const base = ui.getState();
  const { opening, route } = base;
  const ages = Object.fromEntries(Array.from({ length: opening.end - opening.age + 1 }, (_, offset) => {
    const age = opening.age + offset;
    return [age, `Age ${age} · ${age < route.age ? "Settled" : age === route.age ? "Current" : "Future"}`];
  }));
  const form = showForm(ui, "Browse years", select("age", "Year", ages, Math.min(route.age, opening.end)), "Open year", (values) => {
    const age = Number(values.get("age"));
    if (age < route.age) ledgerDetail(ui, age);
    else if (age === route.age && route.pendingSettlement) responseForm(ui, previewSandboxSettlement(base));
    else editMilestone(ui, undefined, { age });
  });
  const display = () => { form.querySelector('[type="submit"]').textContent = Number(form.elements.age.value) < route.age
    ? "View year and branch" : "Open year"; };
  form.elements.age.addEventListener("change", display);
  display();
}

export function ledgerDetail(ui, selectedAge) {
  const base = ui.getState();
  const rows = ui.getView().rows;
  const row = rows.find(({ age }) => age === selectedAge) ?? rows.at(-1);
  const breakdown = row ? [
    ["Opening liquid assets", row.starting], ["Pay", row.wages], ["Pension", row.pension],
    ["Living costs", -row.living], ["Rent or home maintenance", -row.housingCost], ["Mortgage payment", -row.installment],
    ["Home purchase or sale", row.housingTransaction],
    ...row.eventFlows.map(({ name, change }) => [translate(name) || "Additional cash flow", change]),
    ["Net cash flow", row.cashFlow],
    ...(row.liquid === undefined ? [["Funding shortfall", row.gap]] : [
      ["Investment gains or losses", row.investedGain], ["Closing liquid assets", row.liquid],
      ["Mortgage balance", row.debt], ["Closing net worth", row.netWorth],
    ]),
    ...(row.market?.sourceYear ? [["Historical market year", String(row.market.sourceYear)]] : []),
  ] : [["Opening assets", base.opening.assets]];
  ui.openDialog(row ? `Annual activity · Age ${row.age}` : "Annual activity", `
    ${rows.length ? select("ledgerAge", "Year", Object.fromEntries(rows.map(({ age }) => [age, `Age ${age}`])), row.age) : ""}
    <div class="ledger-year">${breakdown.map(([label, value]) => ui.accountRow(label, value)).join("")}</div>
    ${row?.skipped.length ? "<p>A housing decision could not run because of the current ownership status.</p>" : ""}
    ${row && row.age < base.route.age ? '<button type="button" class="secondary" data-create-branch>Branch from this year</button>' : ""}
    ${row?.liquid === undefined && row ? button("Review shortfall", "review") : ""}`);
  const dialog = ui.getDialog();
  dialog.querySelector('[name="ledgerAge"]')?.addEventListener("change", ({ target }) => ledgerDetail(ui, Number(target.value)));
  dialog.querySelector("[data-create-branch]")?.addEventListener("click", () => {
    if (ui.getState() === base) ui.commit(forkSandbox(base, row.age), "Branch created. The original is saved.", { toTimeline: true });
  });
}

export function responseForm(ui, preview) {
  if (!preview) return;
  const base = ui.getState();
  const { row, upcomingEffects } = preview;
  const title = row.eventTriggers.length === 1 ? translate(row.eventTriggers[0].name) : `Review age ${row.age}`;
  const upcoming = upcomingEffects ?? [];
  const triggerDetails = row.eventTriggers.filter(({ context }) => context);
  const familyEvents = new Set(row.eventTriggers.filter(({ kind }) => kind === "family-illness").map(({ eventId }) => eventId));
  const familyShare = -row.eventFlows.filter(({ eventId, type }) => familyEvents.has(eventId) && type === "expense")
    .reduce((sum, flow) => sum + flow.change, 0) / 2;
  const form = showForm(ui, title, `
    <p>${row.gap > .005 ? "Funding shortfall" : "Projected closing liquid assets"} · ${ui.money(row.gap > .005 ? row.gap : row.liquid)}</p>
    ${row.eventFlows.map(({ name, change }) => ui.accountRow(translate(name) || "Additional cash flow", change)).join("")}
    ${upcoming.length ? `<details><summary>Later years</summary>${upcoming.map(({ name, type, amount, startAge, endAge }) =>
      ui.accountRow(`${startAge === endAge ? startAge : `${startAge}–${endAge}`} · ${translate(name)}`,
        type === "wage-loss" ? `${amount * 100}% of pay` : type === "expense" ? -amount : amount)).join("")}</details>` : ""}
    ${triggerDetails.length ? `<details><summary>Why this happened</summary>${triggerDetails.map(({ context }) =>
      ui.accountRow(translate(context.reason), `${context.probability * 100}% per year · game assumption`)).join("")}</details>` : ""}
    <button type="button" class="secondary" data-response="budget">Adjust living costs</button>
    <button type="button" class="secondary" data-response="income">Add income</button>
    ${familyShare > 0 ? '<button type="button" class="secondary" data-response="family">Share family care costs</button>' : ""}`,
  "Confirm settlement", () => {
    const next = settleSandboxYear(base);
    const remains = Boolean(next.route.pendingSettlement);
    ui.commit(next, remains ? "The year still has a funding shortfall." : "Year settled.", { close: !remains });
    if (remains) responseForm(ui, previewSandboxSettlement(ui.getState()));
  });
  form.querySelectorAll("[data-response]").forEach((control) => {
    control.onclick = () => {
      const kind = control.dataset.response;
      const budget = kind === "budget";
      const name = kind === "family" ? "Family contribution toward care" : "";
      const existing = base.route.actions.findLast((action) => action.age === row.age
        && (budget ? action.type === "budget" : kind === "family" && translate(action.name) === name && action.type === "income"));
      const recentBudget = base.route.actions.filter((action) => action.type === "budget" && action.age <= row.age)
        .sort((a, b) => a.age - b.age).at(-1);
      editMilestone(ui, existing?.id, { age: row.age, response: true, type: budget ? "budget" : "income",
        name, amount: kind === "family" ? Math.round(familyShare * 100) / 100 : Math.ceil(row.gap * 100) / 100,
        living: row.living, rent: recentBudget?.rent ?? base.opening.rent });
    };
  });
}

function withdrawalComparison(ui, result) {
  const { scheduled, total, reached, age, failedBefore, medianOpening, policies } = result;
  if (!scheduled) return "<p>Add a Retire milestone to compare withdrawals. A retirement goal tracks progress.</p>";
  const count = (value, label) => ui.accountRow(label, value + " / " + total);
  return '<details><summary>Retirement withdrawals</summary>'
    + count(reached, "Reached retirement at age " + age)
    + count(failedBefore, "Shortfall before retirement")
    + (medianOpening === null ? "" : ui.accountRow("Median liquid assets at retirement", medianOpening))
    + '<p>Each policy starts with the balance reached on that path. The run protects housing, other bills and 70% of ordinary living costs.</p>'
    + policies.map(({ label, essential, fullBudget, touchedZero }) => '<div class="year-breakdown">'
      + "<h4>" + label + "</h4>"
      + count(essential, "Essential payments covered")
      + count(fullBudget, "Original budget covered")
      + (reached ? ui.accountRow("Reached zero in retirement", touchedZero + " / " + reached) : "")
      + "</div>").join("") + "</details>";
}

export function compare(ui) {
  const base = ui.getState();
  const usd = ui.currency() === "USD";
  const form = showForm(ui, "Risk and comparison", `
    <p>${usd ? "US stock, bond and inflation data, 1928–2025. Amounts are in constant-purchasing-power USD."
      : "Illustrative CNY market and life-event scenarios."} Both routes use the same scenarios. Coverage is the share of those scenarios that pass.</p>
    ${usd ? select("method", "Market test", methods, "historical") : ""}
    ${select("branch", "Compare with", { "": "Current route only", ...Object.fromEntries(base.branches.map(({ id, title }) => [id, ui.escape(translate(title))])) }, base.branches.at(-1)?.id ?? "")}
    <div data-risk-results aria-live="polite"></div>`, "Run risk test", async (values, currentForm, fail) => {
    const results = currentForm.querySelector("[data-risk-results]");
    results.textContent = "Calculating…";
    const other = base.branches.find(({ id }) => id === Number(values.get("branch")));
    let scenarios;
    if (usd) {
      try {
        const dataset = await marketData();
        if (!currentForm.isConnected || !ui.getDialog().open || ui.getState() !== base) return;
        if (currentForm.elements.method.value !== values.get("method") || currentForm.elements.branch.value !== values.get("branch")) return;
        const length = base.opening.end - base.opening.age + 1;
        scenarios = createUsdScenarios(dataset, { length, method: values.get("method"), seed: 42, blockSize: Math.min(5, length) });
      } catch {
        results.replaceChildren();
        return fail("Historical market data is unavailable for this plan.");
      }
    }
    const comparison = other ? [base.route, other] : [base.route];
    const analysis = { compareWithdrawals: true };
    const assessed = comparison.map((route) => ({
      route, result: usd ? assessSandbox(base, route, scenarios, analysis) : stressSandbox(base, route, 64, analysis),
    }));
    let recorded = "";
    if (other) {
      const otherRows = sandboxView({ ...base, route: other }).rows;
      const current = ui.getView().rows.findLast((row) => row.liquid !== undefined
        && otherRows.some((candidate) => candidate.age === row.age && candidate.liquid !== undefined));
      if (current) {
        const alternative = otherRows.find(({ age }) => age === current.age);
        recorded = ui.accountRow(`Recorded liquid assets at age ${current.age}`, `${ui.money(current.liquid)} / ${ui.money(alternative.liquid)}`);
      }
    }
    results.innerHTML = recorded + assessed.map(({ route, result }) => `<section class="ledger-year"><h3>${ui.escape(translate(route.title))}</h3>
      ${ui.accountRow("Scenarios passed", `${result.passed} / ${result.trials}`)}
      ${ui.accountRow("Starting capital for 90% coverage", result.required)}
      ${ui.accountRow("Additional capital", result.additional)}
      ${ui.accountRow("Earliest shortfall", result.earliest === null ? "None" : `Age ${result.earliest}`)}
      ${withdrawalComparison(ui, result.retirement)}</section>`).join("");
  });
  form.elements.branch.addEventListener("change", () => form.querySelector("[data-risk-results]").replaceChildren());
  form.elements.method?.addEventListener("change", () => form.querySelector("[data-risk-results]").replaceChildren());
}

const missing = { age: "starting age", amount: "amount", direction: "income or expense", retirementAge: "a single retirement goal",
  duration: "duration", currency: "matching currency", timing: "timing within the year" };

export function draft(ui) {
  if (ui.getView().done) return planAge(ui);
  const base = ui.getState();
  const form = showForm(ui, "Describe cash flows", `<label>What will happen?<input name="input" maxlength="1000" required
    placeholder="At age 35, pay 2,000 per month for 2 years"></label>
    ${select("method", "Parse with", { rules: "Rules", model: "Language model" }, "rules")}
    <div data-draft-result aria-live="polite"></div>`, "Generate draft", async (values, currentForm, fail) => {
    const input = values.get("input").trim();
    const model = values.get("method") === "model";
    const context = eventContext(base);
    const result = currentForm.querySelector("[data-draft-result]");
    result.textContent = model ? "Generating draft…" : "";
    let candidate;
    try {
      if (model) {
        const local = ["127.0.0.1", "localhost"].includes(location.hostname);
        const endpoint = local ? "http://127.0.0.1:8766/api/event-draft" : "./api/event-draft";
        const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input, context }), signal: AbortSignal.timeout(45_000) });
        if (!response.ok) throw new Error("Model unavailable");
        ({ draft: candidate } = await response.json());
      } else {
        candidate = ruleEventDraft(input, context);
      }
      if (!currentForm.isConnected || !ui.getDialog().open) return;
      if (ui.getState() !== base || currentForm.elements.input.value.trim() !== input || currentForm.elements.method.value !== values.get("method")) {
        result.replaceChildren();
        return fail("The instruction or route changed. Generate a new draft.");
      }
      const ruleEvents = model ? ruleEventDraft(input, context).events : [];
      function display(preview) {
        const { events, missing: incomplete } = preview.draft;
        result.innerHTML = events.map(({ name, amount, age, type, duration, frequency }) =>
          ui.accountRow(`Age ${age} · ${translate(name)}`, `${types[type]} ${type === "expense" ? "−" : "+"}${ui.money(amount)}${frequency === "once" ? " · once" : ` · ${frequency} × ${duration}`}`)).join("");
        if (!preview.canConfirm) return fail(`Clarify ${incomplete.map((issue) => missing[issue]).join(", ")} and generate again.`);
        const conflict = events.some(({ type, age, amount }) => ruleEvents.some((rule) =>
          rule.age === age && rule.amount === amount && rule.type !== type));
        const gap = ({ firstGap }) => firstGap ? `Age ${firstGap.age} · ${ui.money(firstGap.amount)}` : "None";
        const { before, after } = preview.impact;
        result.insertAdjacentHTML("beforeend", `${conflict ? '<p>Check the direction. The rule parser and model disagree about whether money is paid or received.</p>' : ""}
          <details><summary>Projected impact on this path</summary>
          ${ui.accountRow("First shortfall before", gap(before))}${ui.accountRow("First shortfall after", gap(after))}
          ${ui.accountRow("Required capital", `${ui.money(before.required)} → ${ui.money(after.required)}`)}</details>
          <details data-draft-edits><summary>Edit draft details</summary>
            ${events.map((item) => `<div data-draft-event class="form-grid">
              ${text(ui, "draftName", "Name", item.name)}
              ${pair(select("draftType", "Direction", { expense: "Expense", income: "Income" }, item.type),
                numeric("draftAmount", `Amount per payment (${context.currency})`, item.amount, 0.01))}
              ${pair(numeric("draftAge", "Starting age", item.age, context.currentAge, context.endAge, 1),
                select("draftFrequency", "Frequency", { once: "Once", annual: "Yearly", monthly: "Monthly" }, item.frequency))}
              ${numeric("draftDuration", "Duration in payments", item.duration, 1, 1200, 1)}</div>`).join("")}
            <button class="secondary" type="button" data-preview-edits>Preview edits</button>
          </details><button class="secondary" type="button" data-confirm-draft>Confirm and add</button>`);
        const confirm = result.querySelector("[data-confirm-draft]");
        result.querySelector("[data-draft-edits]").oninput = () => { confirm.disabled = true; };
        result.querySelector("[data-preview-edits]").onclick = () => {
          if (ui.getState() !== base) return fail("The route changed. Generate a new draft.");
          const drafts = [...result.querySelectorAll("[data-draft-event]")].map((row) => {
            const get = (name) => row.querySelector(`[name="${name}"]`).value;
            const frequency = get("draftFrequency");
            return { name: get("draftName").trim(), type: get("draftType"), amount: Number(get("draftAmount")),
              currency: context.currency, age: Number(get("draftAge")), frequency, duration: frequency === "once" ? 1 : Number(get("draftDuration")) };
          });
          try { fail(""); display(previewEventDraft(base, { events: drafts, missing: [] })); }
          catch { fail("Check the amounts, starting ages and durations before previewing again."); }
        };
        confirm.onclick = () => {
          if (ui.getState() !== base) return fail("The route changed. Generate a new draft.");
          ui.commit(confirmEventDraft(base, preview), "Confirmed cash flows added to your timeline.", { toTimeline: true });
        };
      }
      display(previewEventDraft(base, candidate));
    } catch {
      result.replaceChildren();
      fail(model ? "The model could not return a valid draft. Try rules or edit the instruction." : "Use an explicit amount, direction and starting age.");
    }
  });
  form.addEventListener("input", ({ target }) => {
    if (target.name === "input" || target.name === "method") form.querySelector("[data-draft-result]").replaceChildren();
  });
}
