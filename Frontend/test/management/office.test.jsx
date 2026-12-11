import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import axios from "axios";
import OfficePage from "../../src/features/management/office/OfficePage.jsx";

vi.mock("axios", () => {
  const request = vi.fn();
  request.get = vi.fn().mockResolvedValue({ data: { projects: [], customers: [] } });
  return { default: request };
});
vi.mock("../../src/app/providers/AuthContext.js", () => ({
  useAuth: () => ({ user: { role: "admin", features: ["crm", "business-management"] } })
}));
vi.mock("../../src/shared/components/PaperlessDocumentViewer.jsx", () => ({ default: () => null }));

it("navigiert aus der Übersicht in die Belegliste und erstellt eine bestätigte Belegplanung", async () => {
  const doc = { id: "document", title: "Holzlieferung", correspondent: "Werkstoff GmbH", status: "inbox" };
  axios.mockImplementation(({ url, method }) => {
    const path = url.replace("/api/management/office", "");
    if (path === "/overview") return Promise.resolve({ data: {
      taskCount: 0, receiptCount: 1, income: "0.00", expense: "0.00", tasks: [], overdueRows: [], updatedAt: new Date().toISOString()
    } });
    if (path === "/receipts") return Promise.resolve({ data: { rows: [doc], hasMore: false } });
    if (path === "/source/paperless/document") return Promise.resolve({ data: {
      id: doc.id, source: "paperless", sourceId: doc.id, eligible: true, kind: "expense", title: doc.title,
      counterparty: doc.correspondent, amount: "", dueDate: "", date: "2026-12-10"
    } });
    if (path === "/plans" && method === "post") return Promise.resolve({ data: { id: "new-plan" } });
    if (path === "/plans/new-plan") return Promise.resolve({ data: {
      id: "new-plan", title: doc.title, amount: "12.34", remaining: "12.34", status: "planned", dueDate: "2026-12-22",
      payments: [], version: 0
    } });
    return Promise.reject(new Error(url));
  });
  render(<MemoryRouter><OfficePage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /Offene Eingangsbelege/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Als Ausgabe planen" }));
  const form = await screen.findByRole("dialog", { name: "Ausgabe planen" });
  expect(within(form).getByLabelText("Geschäftspartner")).toHaveValue("Werkstoff GmbH");
  expect(within(form).getByLabelText("Zahlbetrag in EUR")).toHaveValue("");
  fireEvent.change(within(form).getByLabelText("Zahlbetrag in EUR"), { target: { value: "12,34" } });
  fireEvent.change(within(form).getByLabelText("Fällig am"), { target: { value: "2026-12-22" } });
  expect(axios.mock.calls.some(([request]) => request.method === "post")).toBe(false);
  fireEvent.click(within(form).getByRole("button", { name: "Planung speichern" }));
  const detail = await screen.findByRole("dialog", { name: "Holzlieferung" });
  expect(within(detail).getByText("Keine erfasst")).toBeInTheDocument();
  expect(within(detail).getByText("Unbekannt")).toBeInTheDocument();
  expect(axios).toHaveBeenCalledWith(expect.objectContaining({
    method: "post", url: "/api/management/office/plans",
    data: expect.objectContaining({ sourceId: "document", amount: "12,34", dueDate: "2026-12-22" })
  }));
});
