import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import axios from "axios";
import CustomerDocuments from "../../src/features/customers/components/CustomerDocuments.jsx";

vi.mock("axios", () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const customer = { id: "customer-1", lastName: "Müller", projects: [{ id: "project-1", title: "Büro" }] };
const pending = { id: "upload-1", fileName: "Rechnung.pdf", status: "assignment_pending", error: "Kundenzuordnung fehlgeschlagen." };

function mount(props = {}) {
  const handlers = { onRefresh: vi.fn().mockResolvedValue(), openFile: vi.fn(), openDocument: vi.fn() };
  const rendered = render(<CustomerDocuments customer={customer} canUsePaperless {...handlers} {...props} />);
  return { ...rendered, ...handlers };
}

const uploadButton = name => within(screen.getByRole("region", { name })).getByRole("button", { name: "Datei hochladen" });
const chooseFile = file => fireEvent.change(screen.getByLabelText("Datei auswählen"), { target: { files: [file] } });

describe("Kundendateien", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    axios.get.mockImplementation(url => Promise.resolve({ data: url.endsWith("/availability") ? { connected: true } : { uploads: [] } }));
  });

  it("lädt per Drag & Drop eine Carpenters-Datei ohne Paperless-Berechtigung und öffnet die PDF", async () => {
    const { onRefresh, openFile } = mount({ canUsePaperless: false });
    expect(uploadButton("Paperless")).toBeDisabled();
    let finish;
    axios.post.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.click(uploadButton("Kundendateien"));
    expect(screen.getByRole("radio", { name: /Carpenters/ })).toBeChecked();
    expect(screen.getByText(/Zugeordnet zu/)).toHaveTextContent("Müller");
    expect(screen.queryByLabelText("Projekt (optional)")).not.toBeInTheDocument();
    const file = new File(["%PDF-1.7"], "Auftrag.pdf", { type: "application/pdf" });
    fireEvent.drop(screen.getByLabelText("Datei auswählen").closest("label"), { dataTransfer: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Hochladen" }));
    fireEvent.click(screen.getByRole("button", { name: "Hochladen" }));
    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, body] = axios.post.mock.calls[0];
    expect(url).toBe("/api/files/upload");
    expect(body.get("entity")).toBe("customer");
    expect(body.get("entityId")).toBe(customer.id);
    expect(body.get("file").name).toBe("Auftrag.pdf");
    const fileEntry = { id: "file-1", mimeType: "application/pdf" };
    finish({ data: { fileEntry } });
    await waitFor(() => expect(openFile).toHaveBeenCalledWith(fileEntry));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("prüft das Paperless-Dateiformat und lässt den Zielwechsel zu Carpenters zu", async () => {
    mount();
    await waitFor(() => expect(uploadButton("Paperless")).toBeEnabled());
    fireEvent.click(uploadButton("Paperless"));
    expect(screen.getByRole("radio", { name: /Paperless/ })).toBeChecked();
    const csv = new File(["a,b"], "liste.csv", { type: "text/csv" });
    chooseFile(csv);
    expect(screen.getByRole("alert")).toHaveTextContent("PDF- oder JPEG");
    expect(screen.getByRole("button", { name: "Hochladen" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Carpenters/ }));
    chooseFile(csv);
    expect(screen.getByRole("button", { name: "Hochladen" })).toBeEnabled();
  });

  it("zeigt den Ausfall von Paperless und lässt den Carpenters-Upload verfügbar", async () => {
    axios.get.mockImplementation(url => url.endsWith("/availability")
      ? Promise.reject({ response: { data: { message: "Paperless ist nicht erreichbar." } } })
      : Promise.resolve({ data: { uploads: [] } }));
    mount();
    expect(await screen.findByText("Paperless ist nicht erreichbar.")).toBeInTheDocument();
    expect(uploadButton("Paperless")).toBeDisabled();
    expect(uploadButton("Kundendateien")).toBeEnabled();
  });

  it("zeigt einen wartenden Upload nach erneutem Mount und versucht nur die Zuordnung erneut", async () => {
    axios.get.mockImplementation(url => Promise.resolve({ data: url.endsWith("/availability") ? { connected: true } : { uploads: [pending] } }));
    const { onRefresh, openDocument } = mount();
    expect(await screen.findByText("Upload erfolgt, Kundenzuordnung ausstehend")).toBeInTheDocument();
    axios.post.mockResolvedValue({ data: { upload: { ...pending, status: "linked", documentId: "document-1", error: null } } });
    fireEvent.click(screen.getByRole("button", { name: "Zuordnung erneut versuchen" }));
    await waitFor(() => expect(openDocument).toHaveBeenCalledWith({ id: "document-1", title: "Rechnung.pdf" }));
    expect(axios.post).toHaveBeenCalledExactlyOnceWith("/api/paperless/customer-uploads/customer-1/upload-1/retry");
    expect(onRefresh).toHaveBeenCalled();
  });
});
