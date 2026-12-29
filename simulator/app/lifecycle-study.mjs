import { retirementRules } from "./retirement.mjs";

const number = new Intl.NumberFormat("en");
const percent = new Intl.NumberFormat("en", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = number.format;

export function selectStudyCase(data, market, { block, scenario, housing, age }) {
  const { fixed_plans, retirement_policies } = data.markets[market];
  const fixed = fixed_plans.experiments.find((item) => item.block === block)
    .scenarios.find(({ id }) => id === scenario);
  const lifecycle = retirement_policies.experiments.find((item) => item.block === block
    && item.essential_living_share === retirement_policies.primary_essential_living_share)
    .scenarios.find(({ id }) => id === scenario);
  const matches = (item) => item.housing === housing && item.retirement_age === age;
  return {
    fixed: fixed.routes.find(matches), lifecycle: lifecycle.routes.find(matches),
    earliest: fixed.earliest_age[housing], paths: data.protocol.paths, household: fixed_plans.household,
    annualLiving: data.protocol.annual_ordinary_living_cost_unit,
  };
}

function renderMarket(name, profile, { fixed, lifecycle, earliest, paths, annualLiving, household }) {
  const capital = (amount) => (amount / annualLiving).toFixed(2) + "×";
  const row = (label, value) => '<div class="account-row"><span>' + label + '</span><span>' + value + '</span></div>';
  const money = new Intl.NumberFormat("en", {
    style: "currency", currency: profile === "CN" ? "CNY" : "USD", maximumFractionDigits: 0,
  }).format;
  return '<article class="panel"><h2>' + name + '</h2>'
    + '<p class="note">' + (profile === "CN" ? "Chinese household · CNY" : "U.S. household · USD") + '</p>'
    + '<details><summary>Household assumptions</summary>'
    + row("Starting liquid assets", money(household.initialAssets))
    + row("Annual pay", money(household.salary))
    + row("Annual living costs", money(household.livingCosts))
    + (fixed.housing === "rent" ? row("Annual rent", money(household.rent))
      : row("Home price / down payment", money(household.home.price) + " / " + money(household.home.down))
        + row("Mortgage", household.home.term + " years · " + percent.format(household.home.annualRate)))
    + row("Annual pension", money(household.pension) + " from age " + lifecycle.first_pension_age)
    + '</details>'
    + row("Reached retirement", count(lifecycle.reached_retirement) + " / " + count(paths))
    + row("Median retirement opening balance", lifecycle.median_retirement_opening_liquid === null
      ? "—" : capital(lifecycle.median_retirement_opening_liquid))
    + row("Fixed budget completion", percent.format(fixed.passing / paths))
    + row("Starting capital for 90% coverage", capital(fixed.start_capital))
    + row("Retirement capital for 90% coverage", capital(fixed.retirement_capital))
    + row("Earliest qualifying age (40–65)", earliest ?? "None")
    + '<h3>Whole-plan outcomes by policy</h3><table class="policy-table">'
    + '<thead><tr><th scope="col">Policy</th><th scope="col">Essential costs</th><th scope="col">Full budget</th></tr></thead><tbody>'
    + lifecycle.policies.map((item) => '<tr><th scope="row">'
      + retirementRules.find(({ id }) => id === item.rule).label
      + '</th><td>' + count(item.essential_completed) + '</td><td>' + count(item.full_budget_completed) + '</td></tr>').join("")
    + '</tbody></table></article>';
}

if (typeof document !== "undefined") {
  const form = document.querySelector("#study-controls");
  const status = document.querySelector("#study-status");
  const results = document.querySelector("#study-results");
  try {
    const load = async (file) => {
      const response = await fetch(file);
      if (!response.ok) throw new Error("Study data unavailable");
      return response.json();
    };
    const [china, us] = await Promise.all([
      load("./lifecycle-study-data.json"), load("./lifecycle-study-us-household.json"),
    ]);
    const datasets = { CN: china, US: us };
    const update = () => {
      const values = new FormData(form);
      const selection = {
        housing: values.get("housing"), scenario: values.get("scenario"),
        age: Number(values.get("age")), block: Number(values.get("block")),
      };
      const choice = values.get("household");
      status.textContent = (choice === "local"
        ? "Households and markets both vary. "
        : "The household is held fixed across markets. ")
        + "5,000 paths per market. Balance and capital use the selected household’s annual living-cost unit.";
      results.innerHTML = [["CN", "China market"], ["US", "U.S. market"]].map(([market, title]) => {
        const profile = choice === "local" ? market : choice;
        return renderMarket(title, profile, selectStudyCase(datasets[profile], market, selection));
      }).join("");
    };
    form.addEventListener("change", update);
    update();
  } catch {
    status.textContent = "The study data could not be loaded. Open this page from the local web server.";
  }
}
