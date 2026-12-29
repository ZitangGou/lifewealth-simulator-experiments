const expense = (name, amount, years = 1, offset = 0) => ({ name, type: "expense", amount, years, offset });
const income = (name, amount, years = 1, offset = 0) => ({ name, type: "income", amount, years, offset });
const wageLoss = (name, amount, years = 1) => ({ name, type: "wage-loss", amount, years, offset: 0 });

export const lifeEventTemplates = {
  "family-illness": { name: "家人生病", effects: [
    expense("家庭自付医疗费", 40_000), expense("每年照护费用", 24_000, 3), wageLoss("照护期间工资减少", 0.2),
  ] },
  "own-illness": { name: "自己生病", effects: [
    expense("自付医疗费", 50_000), expense("康复支出", 10_000, 2, 1), wageLoss("病假期间工资减少", 0.4),
  ] },
  marriage: { name: "结婚", effects: [
    expense("婚礼及安家支出", 30_000),
    { ...income("伴侣每年分担的金额", 30_000, 40), untilDivorce: true },
    { ...expense("共同生活新增开支", 12_000, 40), untilDivorce: true },
  ] },
  divorce: { name: "离婚", effects: [
    expense("分居安置和手续费用", 25_000),
  ] },
  childbirth: { name: "生孩子", effects: [
    expense("产育一次支出", 20_000), expense("婴幼儿照护", 24_000, 3),
    expense("养育与教育预算", 12_000, 15, 3), wageLoss("育儿假工资减少", 0.25),
  ] },
  "job-loss": { name: "暂时失业", effects: [wageLoss("停工期间工资减少", 0.5), income("补助或补偿", 0)] },
  custom: { name: "自定义事件", effects: [expense("额外支出", 0)] },
};

export const lifeEffectTypes = { expense: "额外支出", income: "现金流入或节省开支", "wage-loss": "工资减少（按比例）" };

export const defaultEventProfile = { random: true, work: "stable", care: "possible" };

export function validEventProfile(profile) {
  return profile && typeof profile.random === "boolean" && ["stable", "variable"].includes(profile.work)
    && ["possible", "none"].includes(profile.care);
}

export function lifeEventFromTemplate(kind, age) {
  const template = lifeEventTemplates[kind];
  return { type: "life", kind, age, name: template.name, effects: template.effects.map((effect) => ({ ...effect })) };
}

export function validLifeEvent(event, minAge, endAge) {
  return event?.type === "life" && Object.hasOwn(lifeEventTemplates, event.kind)
    && typeof event.name === "string" && event.name.trim().length > 0 && event.name.length <= 80
    && Number.isInteger(event.age) && event.age >= minAge && event.age <= endAge
    && (event.division === undefined || (event.kind === "divorce" && validPropertyDivision(event.division)))
    && Array.isArray(event.effects) && (event.effects.length > 0 || event.division !== undefined) && event.effects.every((effect) =>
      effect && Object.hasOwn(lifeEffectTypes, effect.type) && typeof effect.name === "string"
      && effect.name.trim().length > 0 && effect.name.length <= 80
      && Number.isFinite(effect.amount) && effect.amount >= 0 && effect.amount <= (effect.type === "wage-loss" ? 1 : 1e9)
      && Number.isInteger(effect.offset) && effect.offset >= 0 && effect.offset <= 100
      && Number.isInteger(effect.years) && effect.years >= 1 && effect.years <= 100
      && (effect.untilDivorce === undefined || typeof effect.untilDivorce === "boolean"));
}

export function validPropertyDivision(division) {
  return division && Number.isFinite(division.pool) && division.pool >= 0 && division.pool <= 1e9
    && Number.isFinite(division.held) && division.held >= 0 && division.held <= division.pool
    && Number.isFinite(division.share) && division.share >= 0 && division.share <= 1
    && Number.isInteger(division.years) && division.years >= 1 && division.years <= 20;
}

export function propertyDivisionAdjustment({ pool, held, share }) {
  return (Math.round(pool * 100 * share) - Math.round(held * 100)) / 100;
}

export function lifeEventEffects(event) {
  if (!event.division) return event.effects;
  const { years } = event.division;
  const change = propertyDivisionAdjustment(event.division);
  if (!change) return event.effects;
  const cents = Math.round(Math.abs(change) * 100);
  const annual = Math.floor(cents / years);
  const remaining = cents % years;
  const adjustment = change > 0 ? income : expense;
  const name = change > 0 ? "财产分割收款" : "财产分割付款";
  if (!remaining) return [...event.effects, adjustment(name, annual / 100, years)];
  return [...event.effects,
    ...(annual && years > 1 ? [adjustment(name, annual / 100, years - 1)] : []),
    adjustment(name, (annual + remaining) / 100, 1, years - 1),
  ];
}

export function lifeEffectEnd(event, effect, events) {
  const end = event.age + effect.offset + effect.years;
  if (!effect.untilDivorce) return end;
  return events.reduce((stop, action) => action.type === "life" && action.kind === "divorce" && action.age >= event.age
    ? Math.min(stop, action.age) : stop, end);
}

export function actionEndAge(action, events = []) {
  if (action.type !== "life") return action.age + (action.years ?? 1);
  return Math.max(action.age + 1, ...lifeEventEffects(action).map((effect) => lifeEffectEnd(action, effect, events)));
}

export function activeLifeEffects(event, age, events) {
  return lifeEventEffects(event).filter((effect) => age >= event.age + effect.offset && age < lifeEffectEnd(event, effect, events));
}
