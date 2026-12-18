import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("axios", () => ({ default: mocks }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({
  default: () => <div data-testid="sidebar" />,
}));

import NewCustomerPage from "../../src/features/customers/pages/NewCustomerPage.jsx";
import EditCustomerPage from "../../src/features/customers/pages/EditCustomerPage.jsx";
import { createEditorCommandRegistry, EditorCommandContext } from "../../src/shared/workspace/editor-commands.js";

function renderContact(path) {
  const commands = createEditorCommandRegistry();
  const rendered = render(
    <EditorCommandContext.Provider value={commands}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/Kontakte/new" element={<NewCustomerPage />} />
          <Route path="/Kontakte/edit/:userid" element={<EditCustomerPage />} />
          <Route path="/Kontakte/info/:userid" element={<div>Kontaktdetails</div>} />
        </Routes>
      </MemoryRouter>
    </EditorCommandContext.Provider>
  );
  return { ...rendered, commands };
}

describe("Kundenformular", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.post.mockResolvedValue({ data: { id: "customer-1" } });
  });

  it("legt einen Kontakt mit Nachname, optionalem Vornamen und der ersten Postadresse an", async () => {
    const { container } = renderContact("/Kontakte/new");
    expect(container.querySelector("[data-tour='contact-form']")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Nicht angemeldet" })).toBeChecked();
    expect(screen.queryByLabelText("Kundenstatus")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Nachname/), { target: { value: "  Müller  " } });
    fireEvent.change(screen.getByLabelText("Anrede"), { target: { value: "frau" } });
    fireEvent.change(screen.getByLabelText("Titel"), { target: { value: "Dr." } });
    fireEvent.change(screen.getByLabelText("Name 2"), { target: { value: "Büro Süd" } });
    fireEvent.change(screen.getByLabelText("Straße"), { target: { value: "Hauptstraße" } });
    fireEvent.change(screen.getByLabelText("Postleitzahl"), { target: { value: "12345" } });
    fireEvent.change(screen.getByLabelText("Ort"), { target: { value: "Ulm" } });
    expect(screen.getByLabelText("Diese Adresse als Postadresse verwenden")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));

    expect(await screen.findByText("Kontaktdetails")).toBeInTheDocument();
    const [url, body] = mocks.post.mock.calls[0];
    expect(url).toBe("/api/customers/new");
    expect(body).toMatchObject({
      lastName: "Müller", firstName: null, salutation: "frau", academicTitle: "Dr.",
      name2: "Büro Süd", newsletterOptIn: false, useFirstAddressAsPostal: true
    });
    expect(body).not.toHaveProperty("customerStatus");
  });

  it("markiert einen fehlenden Nachnamen auch bei eingegebener Firma und behält Daten nach Fehlern", async () => {
    mocks.post.mockRejectedValueOnce({ response: { data: { message: "Speichern fehlgeschlagen" } } });
    renderContact("/Kontakte/new");
    fireEvent.change(screen.getByLabelText("Firma"), { target: { value: "Test GmbH" } });
    const lastName = screen.getByLabelText(/Nachname/);
    fireEvent.change(lastName, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Nachname ist erforderlich");
    expect(lastName).toHaveAttribute("aria-invalid", "true");
    expect(mocks.post).not.toHaveBeenCalled();
    fireEvent.change(lastName, { target: { value: "Muster" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Speichern fehlgeschlagen");
    expect(lastName).toHaveValue("Muster");
  });

  it("bearbeitet einen Firmenaltbestand und die Adresse des Deep Links bei unveränderter Postadresse", async () => {
    mocks.get.mockResolvedValue({ data: { customer: {
      id: "customer-1", companyName: "Altbestand", newsletterOptIn: true, preferredPostalAddressId: "address-1",
      addresses: [
        { id: "address-1", street: "Poststraße", city: "Ulm" },
        { id: "address-2", street: "Werkstraße", city: "Ulm" },
        { id: "address-3", street: "Gelöscht", deletedAt: "2026-01-01" }
      ]
    } } });
    renderContact("/Kontakte/edit/customer-1?adresse=address-2");
    const street = await screen.findByLabelText("Straße");
    expect(street).toHaveValue("Werkstraße");
    expect(screen.getByLabelText("Postadresse")).toHaveValue("address-1");
    expect(screen.queryByRole("option", { name: /Gelöscht/ })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Angemeldet" })).toBeChecked();
    fireEvent.change(street, { target: { value: "Werkstraße Süd" } });
    fireEvent.click(screen.getByRole("radio", { name: "Nicht angemeldet" }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
    expect(mocks.post.mock.calls[0][1]).toMatchObject({
      addressId: "address-2", street: "Werkstraße Süd", lastName: null, newsletterOptIn: false
    });
    expect(mocks.post.mock.calls[0][1]).not.toHaveProperty("preferredPostalAddressId");
  });

  it("registriert Undo, Redo und Save und sendet während des Speicherns nur einen Request", async () => {
    const { commands } = renderContact("/Kontakte/new");
    const lastName = screen.getByLabelText(/Nachname/);
    const guard = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    fireEvent.change(lastName, { target: { value: "Muster" } });
    expect(guard()).toBe(false);
    act(() => { commands.execute("undo", lastName, document); });
    expect(lastName).toHaveValue("");
    expect(guard()).toBe(true);
    act(() => { commands.execute("redo", lastName, document); });
    expect(lastName).toHaveValue("Muster");

    let finish;
    mocks.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    act(() => { commands.execute("save", lastName, document); });
    const form = lastName.closest("form");
    fireEvent.submit(form);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Wird gespeichert …" })).toBeDisabled();
    finish({ data: { id: "customer-1" } });
    expect(await screen.findByText("Kontaktdetails")).toBeInTheDocument();
    expect(guard()).toBe(true);
  });

  it("bietet bei einer fremden Adresse keinen Save an", async () => {
    mocks.get.mockResolvedValue({ data: { customer: { id: "customer-1", addresses: [] } } });
    renderContact("/Kontakte/edit/customer-1?adresse=foreign");
    expect(await screen.findByRole("alert")).toHaveTextContent("gehört nicht zu diesem Kontakt");
    expect(screen.queryByRole("button", { name: "Speichern" })).not.toBeInTheDocument();
  });
});
