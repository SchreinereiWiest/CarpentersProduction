import { productiveTimeRows } from "../utils/workforceMetrics.js";

const total = values => values.reduce((sum, value) => sum + value, 0);

// Verteilt Cent oder Hundertstelstunden, ohne die Jahressumme durch Rundung zu verändern.
function allocateUnits(units, weights) {
  const weightTotal = total(weights);
  if (!weightTotal) return weights.map(() => 0);
  const exact = weights.map(weight => units * weight / weightTotal);
  const allocated = exact.map(Math.floor);
  const remaining = units - total(allocated);
  const byRemainder = exact.map((value, index) => ({ index, fraction: value - allocated[index] }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { index } of byRemainder.slice(0, remaining)) allocated[index]++;
  return allocated;
}

function recordedMinutes(timeSummary) {
  const byEmployee = new Map();
  for (const row of productiveTimeRows(timeSummary)) {
    const minutes = Number(row.minutes);
    if (!Number.isFinite(minutes) || minutes <= 0) continue;
    if (!byEmployee.has(row.userId)) byEmployee.set(row.userId, { total: 0, byActivity: new Map() });
    const recorded = byEmployee.get(row.userId);
    recorded.total += minutes;
    if (!row.customWorkType) {
      recorded.byActivity.set(row.workType, (recorded.byActivity.get(row.workType) || 0) + minutes);
    }
  }
  return byEmployee;
}

export function prepareRateAllocation({ employees, employeeProfiles, timeSummary }, activities, previousTimeSummary) {
  const current = recordedMinutes(timeSummary);
  const previous = recordedMinutes(previousTimeSummary);
  const salaries = new Map((employeeProfiles || []).map(profile => [profile.userId, Number(profile.annualSalary) || 0]));

  return employees.map(employee => {
    const currentMinutes = activities.map(({ id }) => current.get(employee.id)?.byActivity.get(id) || 0);
    const previousMinutes = activities.map(({ id }) => previous.get(employee.id)?.byActivity.get(id) || 0);
    const previousTotal = total(previousMinutes);
    const currentTotal = total(currentMinutes);
    const distribution = previousTotal ? previousMinutes : currentMinutes;
    const percentUnits = allocateUnits(10000, distribution);
    const currentProductive = current.get(employee.id)?.total || 0;
    const previousProductive = previous.get(employee.id)?.total || 0;
    const annualMinutes = currentProductive || previousProductive;
    return {
      id: employee.id,
      name: employee.name,
      annualSalary: salaries.get(employee.id) || 0,
      currentMinutes,
      previousMinutes,
      hasPrevious: previousTotal > 0,
      hasCurrent: currentTotal > 0,
      annualHours: annualMinutes ? Math.round(annualMinutes / 60 * 100) / 100 : "",
      hoursSource: currentProductive ? "workforce" : previousProductive ? "previous" : "manual",
      keys: Object.fromEntries(activities.map(({ id }, index) => [id, distribution[index] ? percentUnits[index] / 100 : ""]))
    };
  });
}

export function calculateRateAllocation(employees, activities, selection) {
  const rows = activities.map(activity => ({ id: activity.id, name: activity.name, employees: [], hours: 0, personnel: 0 }));
  let valid = true;
  let unallocatedSalary = 0;
  const missingSalary = [];
  const keyTotals = [];
  const allocatedEmployees = [];
  for (const employee of employees) {
    const keys = activities.map(({ id }) => Number(employee.keys[id]));
    const keyUnits = keys.map(value => Math.round(value * 100));
    const keyTotal = total(keyUnits);
    keyTotals.push(keyTotal / 100);
    const hours = Number(employee.annualHours);
    const hasAllocation = keys.some(value => value !== 0);
    const usable = keyTotal === 10000 && keys.every(value => Number.isFinite(value) && value >= 0 && value <= 100)
      && Number.isFinite(hours) && hours > 0 && hours <= 1_000_000;
    if (hasAllocation && !usable) valid = false;
    if (!usable && employee.annualSalary > 0) unallocatedSalary += employee.annualSalary;
    if (usable) {
      allocatedEmployees.push({ userId: employee.id, annualHours: hours,
        keys: Object.fromEntries(activities.map(({ id }, index) => [id, keyUnits[index] / 100])) });
      if (!employee.annualSalary) missingSalary.push(employee.name);
    }
    const hoursUnits = allocateUnits(usable ? Math.round(hours * 100) : 0, usable ? keyUnits : []);
    const salaryUnits = allocateUnits(usable ? Math.round(employee.annualSalary * 100) : 0, usable ? keyUnits : []);
    rows.forEach((row, index) => {
      const rowHours = hoursUnits[index] || 0;
      const rowSalary = salaryUnits[index] || 0;
      row.employees.push({ hours: rowHours / 100, personnel: rowSalary / 100 });
      row.hours += rowHours;
      row.personnel += rowSalary;
    });
  }

  const preview = rows.map((row, index) => {
    const selected = Object.hasOwn(selection, row.id) ? selection[row.id] : row.hours > 0;
    return {
      ...row,
      selected,
      hours: row.hours / 100,
      personnel: row.personnel / 100,
      effectiveHours: selected ? row.hours / 100 : Math.max(0, Number(activities[index].productiveHours) || 0)
    };
  });
  const productive = total(preview.map(row => row.effectiveHours));
  return {
    rows: preview.map(row => ({ ...row, overheadShare: productive ? row.effectiveHours / productive * 100 : 0 })),
    keyTotals, valid, unallocatedSalary, missingSalary, allocatedEmployees
  };
}
