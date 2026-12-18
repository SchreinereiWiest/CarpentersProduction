import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("axios", () => ({ default: mocks }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));

import { AuthContext } from "../../src/app/providers/AuthContext.js";
import CustomersPage from "../../src/features/customers/pages/CustomersPage.jsx";
import CustomerImportStep from "../../src/features/onboarding/steps/CustomerImportStep.jsx";

const csvText = 'Firma;Nachname;PLZ;Anrede;Titel;Name 2;Ignorieren\r\n"Schreinerei; Süd";Müller;01234;Frau;Dr.;Büro Süd;1\r\nMuster;Muster;12345;;;;2\r\n;;;;;;3\r\n';
const chooseCsv = (container, text = csvText) => fireEvent.change(
  container.getByLabelText("CSV-Kontaktliste auswählen"),
  { target: { files: [new File([text], "kontakte.csv", { type: "text/csv" })] } }
);
const previewResult = {
  total: 3, new: 1, skipped: 1, invalid: 1, imported: 0,
  rows: [
    { line: 2, status: "new", reasons: [], values: { companyName: "Schreinerei; Süd", postalCode: "01234", salutation: "frau", academicTitle: "Dr.", name2: "Büro Süd" } },
    { line: 3, status: "duplicate", reasons: ["Kundennummer bereits im Bestand."] },
    { line: 4, status: "invalid", reasons: ["Name oder Firma fehlt."] }
  ]
};
const finalResult = {
  ...previewResult, new: 0, imported: 1,
  rows: [{ line: 2, status: "imported", reasons: [] }, ...previewResult.rows.slice(1)]
};

function CurrentLocation() {
  const { pathname, search } = useLocation();
  return <output aria-label="Aktueller Pfad">{pathname + search}</output>;
}

function mountList(user = { role: "admin", features: ["crm"] }) {
  return render(
    <AuthContext.Provider value={{ user }}>
      <MemoryRouter initialEntries={["/Kontakte?type=company&search=M%C3%BCller&page=2"]}>
        <CustomersPage />
        <CurrentLocation />
      </MemoryRouter>
    </AuthContext.Provider>
  );
}

describe("Gemeinsamer CSV-Kontaktimport", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.get.mockResolvedValue({ data: { customers: [], totalPages: 2, totalCustomers: 20 } });
    mocks.post.mockImplementation(url => url.endsWith("/preview")
      ? Promise.resolve({ data: previewResult })
      : Promise.resolve({ data: finalResult }));
  });

  it("öffnet links neben Neuer Kontakt und behält die Listenfilter beim Schließen bei", async () => {
    mountList();
    const trigger = screen.getByRole("button", { name: "Kontakte importieren" });
    const create = screen.getByRole("link", { name: "Neuer Kontakt" });
    expect(trigger.nextElementSibling).toBe(create);
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Kontakte importieren" });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(screen.getByLabelText("Aktueller Pfad")).toHaveTextContent("/Kontakte?type=company&search=M%C3%BCller&page=2");
    expect(mocks.post).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
  });

  it.each([
    { role: "manager", features: ["crm"] },
    { role: "admin", features: [] }
  ])("blendet den Import ohne Berechtigung aus (%o)", async user => {
    mountList(user);
    expect(screen.queryByRole("button", { name: "Kontakte importieren" })).not.toBeInTheDocument();
    expect(await screen.findByText("20 Kontakte")).toBeInTheDocument();
  });

  it("prüft die transformierten Werte, bestätigt bewusst und lädt dieselbe Listenabfrage neu", async () => {
    let finish;
    mocks.post.mockImplementation(url => url.endsWith("/preview")
      ? Promise.resolve({ data: previewResult })
      : new Promise(resolve => { finish = resolve; }));
    mountList();
    fireEvent.click(screen.getByRole("button", { name: "Kontakte importieren" }));
    const dialog = screen.getByRole("dialog");
    const content = within(dialog);
    chooseCsv(content);
    expect(await content.findByLabelText("Firma")).toHaveValue("Firma");
    expect(content.getByLabelText("Name 2")).toHaveValue("Name 2");
    fireEvent.change(content.getByLabelText("Notiz"), { target: { value: "Ignorieren" } });
    fireEvent.click(content.getByRole("button", { name: "Vorschau prüfen" }));
    expect(await content.findByText("Prüfen und bestätigen")).toBeInTheDocument();
    const payload = mocks.post.mock.calls[0][1];
    expect(payload.customers[0]).toMatchObject({
      companyName: "Schreinerei; Süd", lastName: "Müller", postalCode: "01234", name2: "Büro Süd", notes: "1"
    });
    expect(payload.lineNumbers).toEqual([2, 3, 4]);
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/customers/import/preview", payload);
    expect(content.getByText("Zeile 3 · Dublette")).toBeInTheDocument();
    expect(content.getByText("Name oder Firma fehlt.")).toBeInTheDocument();

    const confirm = content.getByRole("button", { name: "1 neuen Kontakt importieren" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(dialog).toBeInTheDocument();
    expect(content.getByRole("button", { name: "Schließen" })).toBeDisabled();
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(mocks.post).toHaveBeenLastCalledWith("/api/customers/import", payload);

    mocks.get.mockResolvedValue({ data: { customers: [], totalPages: 2, totalCustomers: 21 } });
    finish({ data: finalResult });
    expect(await content.findByText("Importergebnis")).toBeInTheDocument();
    expect(await screen.findByText("21 Kontakte")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenLastCalledWith("/api/customers/all",
      expect.objectContaining({ params: { page: 2, search: "Müller", type: "company", status: "" } }));
    fireEvent.click(content.getByRole("button", { name: "Fertig" }));
    expect(screen.getByLabelText("Aktueller Pfad")).toHaveTextContent("/Kontakte?type=company&search=M%C3%BCller&page=2");
  });

  it("verwendet im Onboarding dieselbe Vorschau und verwirft sie bei wechselnder Zuordnung", async () => {
    render(<CustomerImportStep />);
    const selectedFile = new File([csvText], "kontakte.csv", { type: "text/csv" });
    fireEvent.drop(screen.getByLabelText("CSV-Kontaktliste auswählen").closest("label"), { dataTransfer: { files: [selectedFile] } });
    fireEvent.click(await screen.findByRole("button", { name: "Vorschau prüfen" }));
    expect(await screen.findByRole("button", { name: "1 neuen Kontakt importieren" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("PLZ"), { target: { value: "" } });
    expect(screen.queryByRole("button", { name: "1 neuen Kontakt importieren" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Vorschau prüfen" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
    expect(mocks.post.mock.lastCall[1].customers[0].postalCode).toBe("");
  });

  it("meldet eine ungültige Datei und sendet weder Vorschau noch Import", async () => {
    render(<CustomerImportStep />);
    chooseCsv(screen, 'Firma;Notiz\r\nMuster;"offen');
    expect(await screen.findByRole("alert")).toHaveTextContent("nicht geschlossen");
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
