import test from "node:test";
import assert from "node:assert/strict";
import { asMoney, occurrenceDays, forecast, positiveAmount, planStatus } from "../../src/modules/management/office/cash.js";
import { invoiceEligible, sourceIssue } from "../../src/modules/management/office/sources.js";

test("Zahlbeträge sind positive Centwerte; Monatsserien behalten ihren Ankertag", () => {
  assert.equal(positiveAmount("0,01"), "0.01");
  assert.equal(positiveAmount("999999999999.99"), "999999999999.99");
  for (const value of ["", "0", "-1", "3,141", "1e2", "1000000000000", NaN]) assert.throws(() => positiveAmount(value));
  assert.deepEqual([...occurrenceDays({ date: "2027-01-31", repeatMonths: 1 }, "2027-04-30")],
    ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual([...occurrenceDays({ date: "2026-10-31", repeatMonths: 3, repeatUntil: "2027-04-30" }, "2027-12-31")],
    ["2026-10-31", "2027-01-31", "2027-04-30"]);
  assert.deepEqual([...occurrenceDays({ date: "2028-02-29", repeatMonths: 12 }, "2032-03-01")],
    ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
});

test("Teilzahlung wirkt einmal im Ist; nur der offene planbare Rest wirkt in der Vorschau", () => {
  const obligation = { kind: "expense", dueDate: "2026-12-31", expectedDate: "2027-01-02", amount: "12.34",
    payments: [{ amount: "2.00", date: "2026-12-30" }, { amount: "3.01", date: "2026-12-31" }] };
  const income = { kind: "income", dueDate: "2027-01-01", amount: "100.02", payments: [] };
  const dropped = { ...income, sourceIssue: "Storno" };
  const overdue = { ...income, amount: "14.00", dueDate: "2026-12-29" };
  const rows = [obligation, income, overdue, dropped, { ...income, cancelled: true }];
  const output = forecast(rows, { amount: "20.00", date: "2026-12-30" }, "2027-01-02", "2027-01-31", "2026-12-31");
  assert.equal(output.actual, "16.99");
  assert.equal(output.projected, "109.68");
  assert.equal(output.income, "0.00");
  assert.equal(output.expense, "7.33");
  assert.equal(output.overdue, "14.00");
  assert.equal(output.reviewCount, 1);
  assert.equal(planStatus(obligation, "2026-12-31"), "partial");
  assert.equal(forecast(rows, null, "2026-12-31", "2027-01-31", "2026-12-31").projected, null);
  assert.equal(asMoney(-1n), "-0.01");
});

test("Nur berechtigte Rechnungszustände zählen, Änderungen und Löschung werden erkannt", () => {
  const document = { status: "sent", documentType: "invoice", totals: { gross: 82 }, dueAt: "2027-01-01", currency: "EUR" };
  const plan = { sourceKey: "office:commercial:re", source: "commercial", sourceSnapshot: { gross: 82, due: "2027-01-01", type: "invoice", overlap: false } };
  assert.equal(invoiceEligible(document), true);
  assert.equal(invoiceEligible({ ...document, documentType: "quote" }), false);
  assert.equal(invoiceEligible({ ...document, status: "draft" }), false);
  assert.equal(sourceIssue(plan, document), null);
  assert.match(sourceIssue(plan, { ...document, hasPartial: true }), /Abschlag/);
  assert.match(sourceIssue(plan, { ...document, status: "cancelled" }), /storniert/);
  assert.match(sourceIssue(plan, { ...document, status: "paid" }), /Ist-Zahlung/);
  assert.match(sourceIssue(plan, { ...document, totals: { gross: 83 } }), /geändert/);
  assert.match(sourceIssue(plan, null), /fehlt/);
});
