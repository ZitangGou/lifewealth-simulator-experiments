import { defaultEventProfile } from "./life-events.mjs";
import { newSandbox, openingDefaults } from "./sandbox.mjs";

// Source: FinLife 2, lifewealth/profiles.py, 2024 snapshot supplied by the course team.
const cities = {
  shanghai: { name: "Shanghai", region: "east", tier: "first", disposableIncome: 88_366 },
  beijing: { name: "Beijing", region: "east", tier: "first", disposableIncome: 85_415 },
  shenzhen: { name: "Shenzhen", region: "east", tier: "first", disposableIncome: 81_123 },
  guangzhou: { name: "Guangzhou", region: "east", tier: "first", disposableIncome: 77_814 },
  hangzhou: { name: "Hangzhou", region: "east", tier: "new-first", disposableIncome: 76_777 },
  nanjing: { name: "Nanjing", region: "east", tier: "new-first", disposableIncome: 75_180 },
  tianjin: { name: "Tianjin", region: "east", tier: "new-first", disposableIncome: 53_581 },
  wuhan: { name: "Wuhan", region: "central", tier: "new-first", disposableIncome: 59_732 },
  chengdu: { name: "Chengdu", region: "west", tier: "new-first", disposableIncome: 52_024 },
  changsha: { name: "Changsha", region: "central", tier: "new-first", disposableIncome: 63_660 },
  qingdao: { name: "Qingdao", region: "east", tier: "new-first", disposableIncome: 59_922 },
  "urban-average": { name: "National urban average", region: "national", tier: "national", disposableIncome: 54_188, consumptionRate: 0.638 },
};

const roles = {
  student_undergrad: { name: "Undergraduate student", age: 20, assets: 30_000, expenseRatio: 0.55, careerAge: 22 },
  student_grad: { name: "Graduate student", age: 24, assets: 50_000, expenseRatio: 0.60, careerAge: 25, entrySalaryFactor: 1.6 },
  fresh_grad: { name: "Recent graduate", age: 24, assets: 60_000, expenseRatio: 0.90, incomeMode: "entry" },
  professional: { name: "Working professional", age: 30, assets: 200_000, expenseRatio: 1, incomeMode: "wage" },
  public_teacher: { name: "Public-sector employee or teacher", age: 28, assets: 150_000, expenseRatio: 0.95, incomeMode: "public" },
  freelance: { name: "Freelancer", age: 28, assets: 80_000, expenseRatio: 1, incomeMode: "freelance" },
};

const regionalWages = {
  east: [143_712, 77_585], central: [98_090, 57_363], west: [110_376, 60_047], national: [124_110, 69_476],
};
const tiers = {
  first: { wageFactor: 1.35, entrySalary: 84_000 },
  "new-first": { wageFactor: 1.10, entrySalary: 72_000 },
  national: { wageFactor: 1, entrySalary: 66_000 },
};
const publicFactors = { east: 1.15, central: 0.85, west: 0.90, national: 1 };
const educationWage = 126_185;
const takeHomeFactor = 0.85;
const housingShare = 0.232;
const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

function annualIncome(city, role) {
  const tier = tiers[city.tier];
  if (role.incomeMode === "entry") return tier.entrySalary;
  if (role.incomeMode === "public") return educationWage * publicFactors[city.region];
  const [nonPrivate, privateWage] = regionalWages[city.region];
  const wage = (nonPrivate * 0.45 + privateWage * 0.55) * tier.wageFactor;
  return role.incomeMode === "freelance" ? wage * 0.85 : wage;
}

function employmentCosts(city, income, ratio) {
  const relative = Math.max(0.5, income / city.disposableIncome);
  return consumption(city) * relative ** 0.6 * ratio;
}

function consumption(city) {
  return city.disposableIncome * (city.consumptionRate ?? 0.65);
}

function splitCosts(total) {
  const rent = roundMoney(total * housingShare);
  return { living: roundMoney(roundMoney(total) - rent), rent };
}

export function listOpeningPresets() {
  const labels = (entries) => Object.entries(entries).map(([id, { name }]) => ({ id, name }));
  return { cities: labels(cities), roles: labels(roles) };
}

export function deriveOpeningPreset(cityId, roleId) {
  if (!Object.hasOwn(cities, cityId) || !Object.hasOwn(roles, roleId)) throw new RangeError("Unknown city or life stage");
  const city = cities[cityId];
  const role = roles[roleId];
  const student = Boolean(role.careerAge);
  const studentCosts = consumption(city) * role.expenseRatio;
  const referenceIncome = student ? 0 : annualIncome(city, role);
  const costs = student ? studentCosts : employmentCosts(city, referenceIncome, role.expenseRatio);
  const entrySalary = tiers[city.tier].entrySalary * (role.entrySalaryFactor ?? 1);
  const career = student ? { age: role.careerAge, salary: roundMoney(entrySalary * takeHomeFactor),
    ...splitCosts(employmentCosts(city, entrySalary, 0.90)) } : null;
  return {
    city: { id: cityId, name: city.name }, role: { id: roleId, name: role.name },
    opening: { ...openingDefaults, currency: "CNY", age: role.age, end: 90, assets: role.assets,
      salary: roundMoney(referenceIncome * takeHomeFactor), ...splitCosts(costs), pension: 0,
      eventProfile: { ...defaultEventProfile, work: role.incomeMode === "freelance" ? "variable" : "stable" } },
    studentSupport: student ? roundMoney(studentCosts * 0.75) : null,
    career, retirementGoalAge: 60,
    reference: { year: 2024, disposableIncome: city.disposableIncome, annualCosts: roundMoney(costs),
      annualIncomeBeforeAdjustment: student ? null : roundMoney(referenceIncome),
      careerIncomeBeforeAdjustment: student ? entrySalary : null, takeHomeFactor, housingShare },
  };
}

function validateOpening(opening, goalAge) {
  if (opening.currency !== "CNY") throw new RangeError("Opening presets are available only in CNY");
  const { age, end, pensionAge, stock, bond } = opening;
  if (![age, end, pensionAge, goalAge].every(Number.isInteger) || age < 18 || age > 80 || end > 110 || end <= age
    || pensionAge < 18 || pensionAge > 110 || goalAge < age || goalAge > end) {
    throw new RangeError("Check the starting age, end age, pension age and retirement goal");
  }
  for (const key of ["assets", "salary", "living", "rent", "pension", "stock", "bond"]) {
    if (!Number.isFinite(opening[key]) || opening[key] < 0) throw new RangeError("Opening values must be nonnegative numbers");
  }
  if (stock + bond > 1) throw new RangeError("Stocks and bonds cannot exceed 100% in total");
}

function studentActions(opening, support, career) {
  if (opening.salary !== 0 || !Number.isFinite(support) || support < 0) {
    throw new RangeError("Enter student support separately and leave starting salary at zero");
  }
  if (career && (!Number.isInteger(career.age) || career.age <= opening.age || career.age > 110
    || [career.salary, career.living, career.rent].some((value) => !Number.isFinite(value) || value < 0))) {
    throw new RangeError("Career start must follow the opening age and have valid annual amounts");
  }
  const actions = [];
  const endOfSupport = Math.min(career?.age ?? opening.end + 1, opening.end + 1);
  if (support > 0) actions.push({ id: 1, type: "income", name: "Student support", age: opening.age,
    amount: support, years: endOfSupport - opening.age });
  if (career && career.age <= opening.end) {
    actions.push({ id: 2, type: "work", name: "Start working after graduation", age: career.age, amount: career.salary },
      { id: 3, type: "budget", name: "Post-graduation budget", age: career.age, living: career.living, rent: career.rent });
  }
  return actions;
}

export function createSandboxFromPreset(cityId, roleId, options = {}) {
  const preset = deriveOpeningPreset(cityId, roleId);
  const { opening: overrides = {}, seed, studentSupport = preset.studentSupport, career = preset.career,
    retirementGoalAge = Math.min(overrides.end ?? preset.opening.end, Math.max(overrides.age ?? preset.opening.age, preset.retirementGoalAge)) } = options;
  const opening = { ...preset.opening, ...overrides, preset: { cityId, roleId, version: 1 } };
  if (opening.eventProfile === undefined) delete opening.eventProfile;
  validateOpening(opening, retirementGoalAge);
  if (seed !== undefined && !Number.isInteger(seed)) throw new RangeError("The scenario seed must be an integer");
  if (career !== null && (typeof career !== "object" || Array.isArray(career))) {
    throw new RangeError("Career settings must be an object or null");
  }
  if (preset.studentSupport === null && (studentSupport !== null || career !== null)) {
    throw new RangeError("Student support and career transition require a student life stage");
  }
  const actions = preset.studentSupport === null ? [] : studentActions(opening, studentSupport,
    career === null ? null : { ...preset.career, ...career });
  const state = newSandbox(opening, seed);
  return { ...state, route: { ...state.route, actions,
    goals: state.route.goals.map((goal) => goal.kind === "retire" ? { ...goal, age: retirementGoalAge } : goal) } };
}
