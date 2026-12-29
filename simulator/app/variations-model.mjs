// Illustrative fixed-return scenario. All cash flows occur at year end.
export const BASE_AGE = 34;
export const BASE_BALANCE = 310000;
export const TARGET = 6200000;
const rate = .07;
const years = 62 - BASE_AGE;
const eventValue = 420000 * (1 + rate) ** 25 - 180000 * (1 + rate) ** 16;
const saving = Math.round((TARGET - BASE_BALANCE * (1 + rate) ** years - eventValue) / (((1 + rate) ** years - 1) / rate));
export function createRoute() {
  return { name: 'Main route', age: BASE_AGE, start: BASE_AGE, retirement: 62, rate, saving,
    events: [
      { id: 'equity', name: 'Startup equity vesting', age: 37, amount: 420000, category: 'Liquidity', icon: 'growth' },
      { id: 'college', name: 'College 529 tuition', age: 46, amount: -180000, category: 'Education', icon: 'college' },
    ] };
}
export function project(route, end = route.retirement) {
  const rows = [{ age: BASE_AGE, opening: BASE_BALANCE, growth: 0, saving: 0, events: [], closing: BASE_BALANCE }];
  for (let age = BASE_AGE + 1; age <= end; age++) {
    const opening = rows.at(-1).closing;
    const growth = opening * route.rate;
    const events = route.events.filter(event => event.age === age);
    rows.push({ age, opening, growth, saving: route.saving, events,
      closing: opening + growth + route.saving + events.reduce((sum, event) => sum + event.amount, 0) });
  }
  return rows;
}
export function fork(route, name) {
  return { ...structuredClone(route), name, start: route.age };
}

export const SCENARIOS = [
  { id: 'sabbatical', name: 'Variation A', title: 'Sabbatical at 38', events: [
    { id: 'sabbatical-break', name: 'Sabbatical at 38', age: 38, amount: -95000, category: 'Career', icon: 'plane' },
    { id: 'sabbatical-advisory', name: 'Advisory & consulting', age: 41, amount: 580000, category: 'Income', icon: 'work' },
  ] },
  { id: 'home', name: 'Variation B', title: 'Home purchase at 36', events: [
    { id: 'home-purchase', name: 'Home purchase at 36', age: 36, amount: -240000, category: 'Housing', icon: 'home' },
    { id: 'home-refinance', name: 'Refinance & equity', age: 43, amount: 410000, category: 'Liquidity', icon: 'home' },
  ] },
];

// Switching previews replaces their tagged events, so applying twice never doubles a cash flow.
export function previewScenario(route, scenario) {
  const base = fork(route, route.name);
  base.events = base.events.filter(event => !event.scenario);
  const preview = fork(base, scenario.name);
  preview.scenario = scenario.id;
  preview.events.push(...scenario.events.map(event => ({ ...event, scenario: scenario.id })));
  const applicable = scenario.events.every(event => event.age > route.age && event.age <= route.retirement);
  const total = project(preview).at(-1).closing;
  const difference = total - project(base).at(-1).closing;
  return { route: preview, total, difference, applicable };
}

export function accountSnapshot(route, mode = 'simulated') {
  if (mode === 'actual') {
    // Supplied mock account snapshot, never presented as a live connection.
    return { net: 294400, assets: 331200, liabilities: 36800,
      checking: 24200, savings: 52000, portfolio: 177500, retirement: 77500 };
  }
  const net = Math.round(project(route, route.age).at(-1).closing);
  const liabilities = Math.max(35000, -net);
  const assets = net + liabilities;
  // Preserve the reference account allocation as the simulated total changes.
  const checking = Math.round(assets * 28000 / 345000);
  const savings = Math.round(assets * 52000 / 345000);
  const retirement = Math.round(assets * 80000 / 345000);
  return { net, assets, liabilities, checking, savings, retirement,
    portfolio: assets - checking - savings - retirement };
}
