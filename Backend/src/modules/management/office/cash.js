import { day } from "../../../../../Engine/src/management/utils/dates.mjs";
import { invalid } from "../services/validation/values.js";

export const OFFICE_PLAN = "office_plan";
export const OFFICE_SERIES = "office_series";

// Store amounts as decimal strings and calculate exclusively in integer cents.
export function cents(value) {
  const match = /^(-?)(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(String(value ?? "").trim());
  if (!match) invalid("Bitte einen gültigen Eurobetrag mit höchstens zwei Nachkommastellen eingeben.");
  const amount = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
  return match[1] ? -amount : amount;
}

export function asMoney(amount) {
  const absolute = amount < 0n ? -amount : amount;
  return `${amount < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function positiveAmount(value) {
  const amount = cents(value);
  if (amount <= 0n) invalid("Der Betrag muss größer als null sein.");
  return asMoney(amount);
}

export const plusDays = (date, days) => day(new Date(Date.parse(date) + days * 86_400_000));

export function plusMonths(date, months) {
  const [year, month, number] = date.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return day(new Date(Date.UTC(year, month + months - 1, Math.min(number, last))));
}

export function* occurrenceDays(series, end) {
  const start = day(series.date);
  const limit = series.repeatUntil && day(series.repeatUntil) < end ? day(series.repeatUntil) : end;
  if (!series.repeatMonths) return;
  for (let index = 0; ; index++) {
    const date = plusMonths(start, index * series.repeatMonths);
    if (date > limit) return;
    yield date;
  }
}

export const occurrenceKey = (seriesId, date) => `${seriesId}@${day(date)}`;
export const paidCents = row => (row.payments || []).reduce((sum, payment) => sum + cents(payment.amount), 0n);
export const remainingCents = row => {
  const remaining = cents(row.amount) - paidCents(row);
  return remaining > 0n ? remaining : 0n;
};

export function planStatus(row, today) {
  if (row.cancelled) return "cancelled";
  if (!remainingCents(row)) return "completed";
  if (paidCents(row)) return "partial";
  const date = day(row.dueDate);
  return date < today ? "overdue" : date === today ? "due" : "planned";
}

export function forecast(rows, balance, start, end, today) {
  const openingDate = balance ? day(balance.date) : null;
  let actual = balance ? cents(balance.amount) : null;
  let beforeRange = 0n;
  let income = 0n;
  let expense = 0n;
  let overdue = 0n;
  let reviewCount = 0;
  const buckets = new Map();
  const effectiveStart = start > today ? start : today;
  for (const row of rows) {
    const sign = row.kind === "income" ? 1n : -1n;
    for (const payment of row.payments || []) {
      const date = day(payment.date);
      if (openingDate && date > openingDate && date <= today) actual += sign * cents(payment.amount);
    }
    const remainder = remainingCents(row);
    if (row.cancelled || !remainder) continue;
    if (row.sourceIssue) {
      reviewCount++;
      continue;
    }
    if (day(row.dueDate) < today) overdue += remainder;
    const date = day(row.expectedDate || row.dueDate);
    if (date < today || date > end) continue;
    if (date < effectiveStart) {
      beforeRange += sign * remainder;
      continue;
    }
    if (sign > 0n) income += remainder;
    else expense += remainder;
    const flow = buckets.get(date) || [0n, 0n];
    flow[sign > 0n ? 0 : 1] += remainder;
    buckets.set(date, flow);
  }
  let projected = actual === null || end < today ? null : actual + beforeRange;
  const flow = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, [incoming, outgoing]]) => {
    if (projected !== null) projected += incoming - outgoing;
    return { date, income: asMoney(incoming), expense: asMoney(outgoing), balance: projected === null ? null : asMoney(projected) };
  });
  return {
    income: asMoney(income), expense: asMoney(expense), overdue: asMoney(overdue), reviewCount, flow,
    actual: actual === null ? null : asMoney(actual),
    projected: projected === null ? null : asMoney(projected)
  };
}
