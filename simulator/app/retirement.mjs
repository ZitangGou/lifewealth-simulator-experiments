const cents = 0.005;
export const retirementRules = Object.freeze([
  { id: "fixed", label: "Fixed budget" },
  { id: "percentage", label: "4% of balance" },
  { id: "adaptive", label: "3.5% / 4.5%" },
]);

export function settleRetirementYear(rule, liquid, reference, year) {
  // Pension and other income offset any draw. Housing and scheduled bills
  // stay payable even if the policy would otherwise cut the budget.
  let requested = year.planned;
  if (rule !== "fixed") {
    const rate = rule === "percentage" ? 0.04 : liquid < reference ? 0.035 : 0.045;
    requested = Math.max(year.essential, year.income + rate * liquid);
  }
  const available = liquid + year.income;
  const paid = Math.min(available, requested + year.oneOff);
  const target = year.planned + year.oneOff;
  return {
    closing: Math.max(0, available - paid) * year.factor,
    fullBudget: paid >= target - cents,
    essential: paid >= year.essential + year.oneOff - cents,
    coverage: target > 0 ? Math.min(paid / target, 1) : 1,
  };
}

function policyYear(row, essentialShare) {
  const housing = row.housingCost + row.installment;
  let income = row.pension + Math.max(0, row.housingTransaction);
  let oneOff = Math.max(0, -row.housingTransaction);
  for (const { change } of row.eventFlows) {
    income += Math.max(0, change);
    oneOff += Math.max(0, -change);
  }
  return {
    income, oneOff, factor: row.factor,
    planned: housing + row.living,
    essential: housing + essentialShare * row.living,
  };
}

function replayPolicy(rows, years, rule, reserve, retirementYears) {
  let liquid = rows[0].starting;
  let reference = null;
  let touchedZero = false;
  let fullBudget = true;
  let coverage = 0;
  for (const [index, row] of rows.entries()) {
    if (!row.retired) {
      reference = null;
      const available = liquid + row.cashFlow;
      if (available < -cents) return { essential: false, fullBudget: false, touchedZero, coverage: coverage / retirementYears };
      liquid = Math.max(0, available) * row.factor;
      continue;
    }
    reference ??= liquid;
    touchedZero ||= liquid === 0;
    const payment = settleRetirementYear(rule, liquid, reference, years[index]);
    liquid = payment.closing;
    touchedZero ||= liquid === 0;
    fullBudget &&= payment.fullBudget;
    coverage += payment.coverage;
    if (!payment.essential) {
      return { essential: false, fullBudget: false, touchedZero, coverage: coverage / retirementYears };
    }
  }
  const essential = liquid >= reserve - cents;
  return { essential, fullBudget: fullBudget && essential, touchedZero, coverage: coverage / retirementYears };
}

export function compareRetirementPath(rows, { essentialShare = 0.7, reserve = 0 } = {}) {
  const index = rows.findIndex(({ retired }) => retired);
  if (index === -1) return { kind: "no-retirement" };
  if (rows.slice(0, index).some(({ gap }) => gap > cents)) {
    return { kind: "pre-retirement-gap", age: rows[index].age };
  }

  const workingEnd = rows[index - 1];
  const suffix = rows.slice(index);
  const retirementYears = suffix.filter(({ retired }) => retired).length;
  const years = suffix.map((row) => row.retired ? policyYear(row, essentialShare) : null);
  return {
    kind: "retired",
    opening: { age: suffix[0].age, liquid: suffix[0].starting, debt: workingEnd?.debt ?? 0, home: workingEnd?.home ?? 0 },
    policies: retirementRules.map(({ id }) => ({ id, ...replayPolicy(suffix, years, id, reserve, retirementYears) })),
  };
}

export function summarizeRetirement(trials) {
  const reached = trials.filter(({ kind }) => kind === "retired");
  const ordered = reached.map(({ opening }) => opening.liquid).sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  const medianOpening = !ordered.length ? null : ordered.length % 2 ? ordered[middle]
    : (ordered[middle - 1] + ordered[middle]) / 2;
  return {
    total: trials.length, reached: reached.length, medianOpening,
    age: reached[0]?.opening.age ?? trials.find(({ kind }) => kind === "pre-retirement-gap")?.age ?? null,
    scheduled: trials.some(({ kind }) => kind !== "no-retirement"),
    failedBefore: trials.filter(({ kind }) => kind === "pre-retirement-gap").length,
    policies: retirementRules.map(({ id, label }, index) => {
      const outcomes = reached.map(({ policies }) => policies[index]);
      return {
        id, label,
        essential: outcomes.filter(({ essential }) => essential).length,
        fullBudget: outcomes.filter(({ fullBudget }) => fullBudget).length,
        touchedZero: outcomes.filter(({ touchedZero }) => touchedZero).length,
        meanBudgetCoverage: outcomes.length ? outcomes.reduce((sum, { coverage }) => sum + coverage, 0) / outcomes.length : null,
      };
    }),
  };
}
