import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock("axios", () => ({ default: mocks }));
vi.mock("../../src/shared/cache/global-cache.js", () => ({ getGlobalFile: vi.fn().mockResolvedValue(null) }));
vi.mock("../../src/shared/cache/project-cache.js", () => ({ uploadProjectFile: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../src/features/projects/measurement/import/pdf.js", () => ({ renderPdfPages: vi.fn().mockResolvedValue([]) }));
vi.mock("../../src/features/projects/import/cpImport.js", () => ({
  readCpImport: vi.fn().mockResolvedValue({
    expose: { bytes: new Uint8Array(), mimeType: "application/pdf" },
    images: [],
    partList: [],
    cabinets: [],
    materialReferences: []
  }),
  applyMaterialMappings: vi.fn().mockReturnValue([]),
  createCabinetsFromPartList: vi.fn().mockReturnValue([])
}));

import ProjectImportDialog from "../../src/features/projects/import/ProjectImportDialog.jsx";

const dialogMethods = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);

beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } }
  });
});

afterAll(() => {
  for (const method of ["showModal", "close"]) {
    if (dialogMethods[method]) Object.defineProperty(HTMLDialogElement.prototype, method, dialogMethods[method]);
    else delete HTMLDialogElement.prototype[method];
  }
});

describe("Kundenanlage aus dem Projektimport", () => {
  beforeEach(() => {
    mocks.get.mockResolvedValue({ data: { materials: [] } });
    mocks.post.mockImplementation(async (path, body) => {
      if (path === "/api/customers/new") return { data: { id: "customer-1", ...body } };
      if (path === "/api/projects/import") return { data: { projectId: "project-1" } };
      if (path === "/api/projects/new") return { data: { id: "project-1" } };
      throw new Error(`Unerwarteter API-Aufruf: ${path}`);
    });
  });

  it.each(["cproject", "cpimport"])("ordnet einen neuen Kunden direkt dem %s-Import zu", async extension => {
    const onImported = vi.fn();
    const { container } = render(<ProjectImportDialog open canCreateCustomer onClose={vi.fn()} onImported={onImported} />);
    fireEvent.change(container.querySelector('input[type="file"]'), {
      target: { files: [new File(["project"], `Schrank.${extension}`)] }
    });

    fireEvent.click(await screen.findByRole("button", { name: /Neuen Kunden erstellen/ }));
    const dialog = within(screen.getByRole("dialog", { name: "Neuen Kunden erstellen" }));
    fireEvent.change(dialog.getByLabelText("Vorname"), { target: { value: "  Anna " } });
    fireEvent.change(dialog.getByLabelText("Nachname"), { target: { value: "Holz" } });
    fireEvent.click(dialog.getByRole("button", { name: "Erstellen und auswählen" }));
    expect(await screen.findByText("Anna Holz")).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith("/api/customers/new", { firstName: "Anna", lastName: "Holz" });

    fireEvent.click(screen.getByRole("button", { name: "Projekt importieren" }));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith("project-1"));
    if (extension === "cpimport") {
      expect(mocks.post).toHaveBeenCalledWith("/api/projects/new", expect.objectContaining({ customerId: "customer-1" }));
    } else {
      const archivePayload = mocks.post.mock.calls.find(([path]) => path === "/api/projects/import")[1];
      expect(archivePayload.get("customerId")).toBe("customer-1");
    }
  });
});
