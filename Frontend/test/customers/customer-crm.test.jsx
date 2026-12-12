import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { user: { role: "admin", features: ["crm", "work-preparation", "calculation"] } },
  commercial: vi.fn(),
  load: vi.fn(),
  createCommunication: vi.fn(),
  createAppointment: vi.fn(),
  updateAppointment: vi.fn(),
  deleteCommunication: vi.fn(),
  deleteAppointment: vi.fn(),
  savePhoneNote: vi.fn()
}));

vi.mock("../../src/features/customers/crm/customerCrmApi.js", () => ({
  loadCustomerCrm: mocks.load,
  createCustomerCommunication: mocks.createCommunication,
  createCustomerAppointment: mocks.createAppointment,
  updateCustomerAppointment: mocks.updateAppointment,
  deleteCustomerCommunication: mocks.deleteCommunication,
  deleteCustomerAppointment: mocks.deleteAppointment,
  savePhoneCallNote: mocks.savePhoneNote
}));

vi.mock("../../src/shared/components/sideBar.jsx", () => ({
  default: () => <div data-testid="sidebar" />
}));

vi.mock("../../src/app/providers/AuthContext.js", () => ({ useAuth: () => mocks.auth }));
vi.mock("../../src/features/commercial/commercialApi.js", () => ({
  loadCustomerCommercial: mocks.commercial,
  createCommission: vi.fn(),
  createCommercialDocument: vi.fn(),
  deleteCommission: vi.fn()
}));

vi.mock("../../src/features/projects/import/ProjectImportDialog.jsx", () => ({ default: () => null }));

import CustomerDetailsPage from "../../src/features/customers/pages/CustomerDetailsPage.jsx";
import ProtectedRoute from "../../src/app/routing/ProtectedRoute.jsx";

function RoutesForContact() {
  const navigate = useNavigate();
  return <>
    <button onClick={() => navigate(-1)}>Browser zurück</button>
    <Routes>
      <Route path="/" element={<div>Startseite</div>} />
      {[
        ["/Kontakte/:userid", "overview"],
        ["/Kontakte/info/:userid", "overview"],
        ["/Kontakte/info/:userid/crm", "crm"],
        ["/Kontakte/info/:userid/projekte", "projects"],
        ["/Kontakte/info/:userid/dokumente", "documents"]
      ].map(([path, section]) => <Route key={path} path={path} element={
        <ProtectedRoute requiredRole="admin" requiredFeatures={["crm"]}><CustomerDetailsPage section={section} /></ProtectedRoute>
      } />)}
    </Routes>
  </>;
}

const renderContact = (path = "/Kontakte/info/customer-1/crm") =>
  render(<MemoryRouter initialEntries={[path]}><RoutesForContact /></MemoryRouter>);

const crmData = {
  customer: {
    id: "customer-1",
    firstName: "Anna",
    lastName: "Muster",
    companyName: "Muster Möbel",
    customerStatus: "active",
    customerRating: 4,
    newsletterOptIn: false,
    createdAt: "2026-01-02T10:00:00.000Z",
    addresses: [],
    files: [],
    communications: [],
    appointments: [],
    projects: [{
      id: "project-1",
      title: "Küche Muster",
      status: "active",
      description: "Neue Küche",
      startDate: "2026-10-28T10:00:00.000Z",
      estimatedValue: 12000,
      _count: { files: 2 }
    }]
  },
  calendarEvents: [{
    id: "event-1",
    type: "installation",
    title: "Montage Küche",
    startAt: "2026-11-05T08:00:00.000Z",
    endAt: "2026-11-05T15:00:00.000Z",
    project: { id: "project-1", title: "Küche Muster", status: "active" }
  }]
};

describe("Kunden-CRM", () => {
  beforeEach(() => {
    mocks.auth.user = { role: "admin", features: ["crm", "work-preparation", "calculation"] };
    mocks.load.mockClear();
    mocks.load.mockResolvedValue(crmData);
    mocks.commercial.mockResolvedValue({ commissions: [], documents: [], loadErrors: [] });
    mocks.createCommunication.mockResolvedValue({ id: "communication-1" });
  });

  it("zeigt verknüpfte Kalendertermine und erfasst manuellen Schriftverkehr", async () => {
    renderContact();

    expect(await screen.findByRole("heading", { name: "Muster Möbel", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("Montage Küche")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Kontakt erfassen" }));
    fireEvent.change(screen.getByLabelText("Art"), { target: { value: "letter" } });
    fireEvent.change(screen.getByPlaceholderText("Gesprächsnotiz oder Inhalt des Schriftverkehrs"), {
      target: { value: "Angebot per Post versendet" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Kontakt speichern" }));

    await waitFor(() => expect(mocks.createCommunication).toHaveBeenCalledWith(
      "customer-1",
      expect.objectContaining({ type: "letter", content: "Angebot per Post versendet" })
    ));
  });

  it("zeigt importierte E-Mails unveränderlich mit Paperless-Suche an", async () => {
    mocks.load.mockResolvedValue({
      ...crmData,
      customer: {
        ...crmData.customer,
        projects: [],
        communications: [
          {
            id: "mail-1",
            type: "email",
            source: "imap",
            direction: "inbound",
            subject: "Neue Zeichnung",
            content: "Anbei die freigegebene Zeichnung.",
            fromAddress: "anna@example.de",
            toAddresses: ["crm@example.de"],
            occurredAt: "2026-11-10T08:30:00.000Z",
            attachments: [{ name: "zeichnung.pdf", size: 2048 }]
          },
          {
            id: "mail-2",
            type: "email",
            source: "imap",
            direction: "outbound",
            subject: "AW: Neue Zeichnung",
            content: "Vielen Dank, die Zeichnung passt.",
            fromAddress: "crm@example.de",
            toAddresses: ["anna@example.de"],
            occurredAt: "2026-11-10T09:00:00.000Z",
            attachments: []
          }
        ]
      },
      calendarEvents: [],
      integrations: { paperlessBaseUrl: "https://paperless.example.de" }
    });

    renderContact();

    expect(await screen.findByText("Neue Zeichnung")).toBeInTheDocument();
    expect(screen.getByText("Automatisch · Eingehend")).toBeInTheDocument();
    expect(screen.getByText("Automatisch · Ausgehend")).toBeInTheDocument();
    const incomingCard = screen.getByText("Neue Zeichnung").closest("article");
    const outgoingCard = screen.getByText("AW: Neue Zeichnung").closest("article");
    expect(incomingCard.parentElement).toHaveClass("justify-start");
    expect(outgoingCard.parentElement).toHaveClass("justify-end");
    expect(incomingCard.parentElement.parentElement).toHaveClass("max-h-[34rem]", "overflow-y-auto");
    const paperlessLink = screen.getByTitle("In Paperless suchen");
    expect(paperlessLink).toHaveAttribute("href", "https://paperless.example.de/documents?query=zeichnung.pdf");
    expect(screen.queryByRole("button", { name: "Löschen" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Vollbild öffnen" }));
    const dialog = screen.getByRole("dialog", { name: /Kontaktverlauf · Muster Möbel/ });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("zeigt Asterisk-Telefonate mit Dauer und speicherbarer Gesprächsnotiz", async () => {
    mocks.load.mockResolvedValue({
      ...crmData,
      customer: {
        ...crmData.customer,
        projects: [],
        communications: [{
          id: "call-communication-1",
          type: "phone",
          source: "asterisk",
          direction: "inbound",
          subject: "Eingehender Anruf",
          content: "",
          fromAddress: "+49711123450",
          occurredAt: "2026-11-13T09:00:00.000Z",
          phoneCall: {
            status: "ended",
            callerNumber: "+49711123450",
            answeredAt: "2026-11-13T09:00:05.000Z",
            endedAt: "2026-11-13T09:02:10.000Z",
            durationSeconds: 125
          }
        }]
      },
      calendarEvents: []
    });
    mocks.savePhoneNote.mockResolvedValue({ id: "call-communication-1", content: "Rückruf vereinbart" });

    renderContact();

    expect(await screen.findByText("Automatisch · Telefonat")).toBeInTheDocument();
    expect(screen.getByText(/Asterisk · 2 Min. 5 Sek./)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Gesprächsinhalt, Vereinbarungen/), { target: { value: "Rückruf vereinbart" } });
    fireEvent.click(screen.getByRole("button", { name: "Gesprächsinhalt speichern" }));
    await waitFor(() => expect(mocks.savePhoneNote).toHaveBeenCalledWith(
      "customer-1",
      "call-communication-1",
      "Rückruf vereinbart"
    ));
  });
  it("öffnet Projekte und Belege unter demselben Kontaktkopf und kehrt per Verlauf zurück", async () => {
    mocks.load.mockResolvedValue({
      ...crmData,
      customer: {
        ...crmData.customer,
        email: "info@example.de",
        addresses: [{ id: "home", city: "Stuttgart" }, { id: "work", city: "Esslingen" }],
        projects: [
          { ...crmData.customer.projects[0], commissionId: "commission-1" },
          { id: "project-2", title: "Empfangstheke", status: "inactive" }
        ]
      }
    });
    mocks.commercial.mockResolvedValue({
      commissions: [{ id: "commission-1", title: "Innenausbau" }],
      documents: [{ id: "invoice-1", title: "Abschlussrechnung", documentType: "invoice" }],
      loadErrors: []
    });
    renderContact("/Kontakte/customer-1");
    expect(await screen.findByRole("heading", { name: "Muster Möbel" })).toBeInTheDocument();
    expect(screen.getByText("Esslingen")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Adresse 2 bearbeiten" })).toHaveAttribute("href", "/Kontakte/edit/customer-1?adresse=work");
    fireEvent.click(screen.getByRole("link", { name: "Projekte & Kommissionen" }));
    expect(await screen.findByRole("link", { name: "Küche Muster" })).toHaveAttribute("href", "/Projects/project-1");
    expect(screen.getByRole("link", { name: "Großkalkulation" })).toHaveAttribute("href", "/Kommissionen/commission-1");
    expect(screen.getByText("Empfangstheke")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Dokumente & Belege" }));
    expect(await screen.findByRole("link", { name: /Abschlussrechnung/ })).toHaveAttribute("href", "/Belege/invoice-1");
    expect(screen.getByRole("link", { name: "info@example.de" })).toHaveAttribute("href", "mailto:info@example.de");
    fireEvent.click(screen.getByRole("button", { name: "Browser zurück" }));
    expect(await screen.findByText("Empfangstheke")).toBeInTheDocument();
  });

  it("öffnet den Projekttab per Deep Link für einen Privatkontakt ohne Projekte", async () => {
    mocks.load.mockResolvedValue({ customer: { ...crmData.customer, companyName: null, projects: [] } });
    renderContact("/Kontakte/info/customer-1/projekte");
    expect(await screen.findByRole("heading", { name: "Anna Muster" })).toBeInTheDocument();
    expect(screen.getByText("Noch keine Projekte vorhanden.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Projekte & Kommissionen" })).toHaveAttribute("aria-current", "page");
  });

  it("lädt bei fehlendem CRM-Feature keine geschützten Kontaktdaten", async () => {
    mocks.auth.user = { role: "admin", features: ["work-preparation"] };
    renderContact();
    expect(await screen.findByText("Startseite")).toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();
  });

});
