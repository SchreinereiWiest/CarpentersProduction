import axios from "axios";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPlateList } from "@Engine/nesting/createPlates.js";
import PartListDraftPage, { LegacyPartListProjectRedirect } from "../../src/features/projects/part-list/PartListDraftPage.jsx";
import { readPartListDraft } from "../../src/features/projects/part-list/partListDraft.js";
import { getLocalProject } from "../../src/shared/offline/local-projects.js";
import { getCachedProjectFile } from "../../src/shared/cache/project-indexed-db.js";

vi.mock("axios", () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));

function Draft() {
    const { draftId } = useParams();
    return <><output data-testid="draft-id">{draftId}</output><PartListDraftPage /></>;
}

function Result() {
    const { projectId } = useParams();
    return <output data-testid="saved-project">{projectId}</output>;
}

function open(path) {
    return render(<MemoryRouter initialEntries={[path]}>
        <Routes>
            <Route path="/Projects/Create/List" element={<PartListDraftPage />} />
            <Route path="/Projects/Create/:id" element={<LegacyPartListProjectRedirect />} />
            <Route path="/Projects/List/Draft/:draftId?" element={<Draft />} />
            <Route path="/Projects/List/:projectId" element={<Result />} />
        </Routes>
    </MemoryRouter>);
}

async function clickAction(name) {
    const button = await screen.findByRole("button", { name, exact: true });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
}

const original = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
beforeEach(() => {
    axios.get.mockResolvedValue({ data: { materials: [] } });
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { configurable: true, value() { this.open = true; } },
        close: { configurable: true, value() { this.open = false; } }
    });
});
afterEach(() => {
    for (const method of ["showModal", "close"]) {
        if (original[method]) Object.defineProperty(HTMLDialogElement.prototype, method, original[method]);
        else delete HTMLDialogElement.prototype[method];
    }
});

it("pflegt leere Gruppen, Einzelplatten, Kopien und Verschiebungen und speichert nach Reload lokal", async () => {
    open("/Projects/List/Draft");
    await clickAction("Gruppe anlegen");
    const groupDialog = within(screen.getByRole("dialog"));
    fireEvent.change(groupDialog.getByLabelText("Name"), { target: { value: "Schubladen" } });
    fireEvent.change(groupDialog.getByLabelText("Notiz"), { target: { value: "Links beginnen" } });
    fireEvent.click(groupDialog.getByRole("button", { name: "Gruppe speichern" }));
    expect(await screen.findByText("Leere Gruppe")).toBeInTheDocument();

    await clickAction("Einzelbauteil anlegen");
    const partDialog = within(screen.getByRole("dialog"));
    fireEvent.change(partDialog.getByLabelText("Name"), { target: { value: "Blende" } });
    fireEvent.change(partDialog.getByLabelText("Menge gesamt"), { target: { value: "2" } });
    fireEvent.click(partDialog.getByLabelText("Maserung"));
    fireEvent.click(partDialog.getByRole("button", { name: "Platte speichern" }));

    await clickAction("Aktionen für Blende");
    const actions = screen.getByRole("button", { name: "Aktionen für Blende", exact: true });
    expect(actions).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("heading", { name: "Projektdaten" }));
    expect(actions).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Duplizieren" })).not.toBeInTheDocument();
    await clickAction("Aktionen für Blende");
    fireEvent.click(screen.getByRole("button", { name: "Duplizieren" }));
    await screen.findByRole("button", { name: "Blende (Kopie) bearbeiten" });

    const draftId = screen.getByTestId("draft-id").textContent;
    await waitFor(async () => expect((await readPartListDraft(draftId)).parts).toHaveLength(3));
    const draft = await readPartListDraft(draftId);
    const [group, originalPart, copiedPart] = draft.parts;
    expect(copiedPart.PID).not.toBe(originalPart.PID);
    fireEvent.click(screen.getByRole("button", { name: "Aktionen für Blende (Kopie)" }));
    fireEvent.change(screen.getByLabelText("Verschieben nach"), { target: { value: group.PID } });
    await waitFor(async () => expect((await readPartListDraft(draftId)).parts[0].Children[0]).toMatchObject({
        PID: copiedPart.PID, BPID: "Nein", Anzahl: 2, Maserung: "Ja", manual: true
    }));

    await clickAction("Schubladen");
    await clickAction("Blende (Kopie) bearbeiten");
    const editDialog = within(screen.getByRole("dialog", { name: "Bauteil bearbeiten" }));
    fireEvent.change(editDialog.getByLabelText("Name"), { target: { value: "Zweite Blende" } });
    fireEvent.click(editDialog.getByRole("button", { name: "Platte speichern" }));
    await screen.findByRole("button", { name: "Zweite Blende bearbeiten" });
    expect(screen.getByRole("button", { name: "Schubladen", exact: true })).toHaveAttribute("aria-pressed", "false");

    fireEvent.change(screen.getByLabelText("Projektname"), { target: { value: "Werkbank" } });
    fireEvent.change(screen.getByLabelText("Beschreibung"), { target: { value: "Planung für Montag" } });
    await waitFor(async () => expect((await readPartListDraft(draftId)).description).toBe("Planung für Montag"));
    expect(await getLocalProject(draftId)).toBeNull();

    cleanup();
    open(`/Projects/List/Draft/${draftId}`);
    expect(await screen.findByDisplayValue("Werkbank")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zweite Blende bearbeiten" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Projekt speichern" }));
    expect(await screen.findByTestId("saved-project")).toHaveTextContent(draftId);
    expect(await getLocalProject(draftId)).toMatchObject({ title: "Werkbank", description: "Planung für Montag", localOnly: true });
    const { data } = await getCachedProjectFile({ projectId: draftId, file: "list.json" });
    expect(data[0]).toMatchObject({ PID: group.PID, Notiz: "Links beginnen", Children: [{ PID: copiedPart.PID }] });
    expect(createPlateList(data).flatMap(sheet => sheet.plates)).toHaveLength(4);
    expect(axios.post).not.toHaveBeenCalled();
});

it("übernimmt den alten Erstellungslink und leitet gespeicherte Projektlinks um", async () => {
    const handoff = {
        userId: "kunde-42",
        cabinets: [{ id: "cab-1" }],
        cabinetWorkspace: { activePageId: "page-1" },
        partList: [{ PID: "cab-1", Plattentyp: "KO", Objektname: "Korpus", Children: [] }]
    };
    axios.get.mockImplementation(async url => ({
        data: url.endsWith("/kunde-42") ? { customer: { id: "kunde-42", firstName: "Anna", lastName: "Holz" } } : { materials: [] }
    }));
    open({ pathname: "/Projects/Create/List", state: handoff });
    expect(await screen.findByText("Anna Holz")).toBeInTheDocument();
    const draftId = screen.getByTestId("draft-id").textContent;
    await waitFor(async () => expect(await readPartListDraft(draftId)).toMatchObject({
        userId: null, customer: { id: "kunde-42" }
    }));
    const saved = await readPartListDraft(draftId);
    expect(saved).toMatchObject({ cabinets: handoff.cabinets, cabinetWorkspace: handoff.cabinetWorkspace, parts: handoff.partList });
    expect(await getLocalProject(draftId)).toBeNull();

    cleanup();
    open("/Projects/Create/old-project");
    expect(await screen.findByText("old-project")).toBeInTheDocument();
});
