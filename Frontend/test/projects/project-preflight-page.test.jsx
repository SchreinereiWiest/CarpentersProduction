import autoTable from "jspdf-autotable";
import { fireEvent, render, screen, within } from "@testing-library/react";
import axios from "axios";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";
import { newProfile } from "../../src/features/projects/preflight/preflight-ui.js";
import ProjectPreflightPage from "../../src/features/projects/preflight/ProjectPreflightPage.jsx";

vi.mock("axios", () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock("jspdf", () => ({
    jsPDF: class {
        lastAutoTable = { finalY: 30 };
        setFontSize() {}
        text() {}
        save() {}
    }
}));
vi.mock("jspdf-autotable", () => ({ default: vi.fn() }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/components/projectBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/offline/local-projects.js", () => ({ getLocalProject: async () => null }));
vi.mock("../../src/shared/cache/project-cache.js", () => ({ syncProjectForProduction: async () => undefined }));

function renderPage() {
    render(
        <MemoryRouter initialEntries={["/Projects/Preflight/project-1"]}>
            <Routes>
                <Route path="/Projects/Preflight/:projectId" element={<ProjectPreflightPage />} />
            </Routes>
        </MemoryRouter>
    );
}

it("öffnet das Prüfprotokoll für ein Projekt ohne Prüfläufe", async () => {
    axios.get.mockImplementation(async url => ({
        data: url.endsWith("/profile-suggestion") ? {
            profile: {
                innerGap: 4, jointGap: 3, outerGaps: { left: 3, right: 3, top: 0, bottom: 0 },
                tolerance: 0.1, materials: { corpus: { materialId: "white-19" } }, disabled: [], exceptions: []
            },
            sources: { corpus: ["white-19"] }
        } : {
            status: "needsProfile",
            profile: null,
            run: null,
            history: [],
            materials: [
                { id: "white-16", name: "Platinweiß", materialNumber: "W980", thickness: 16 },
                { id: "white-19", name: "Platinweiß", materialNumber: "W980", thickness: 19 }
            ],
            projectTitle: "Küche"
        }
    }));


    renderPage();

    expect(await screen.findByText("Noch keine Prüfläufe gespeichert.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Soll-Profil speichern" })).toBeEnabled();
    const corpus = within(screen.getByRole("group", { name: "Korpus" }));
    const materialSelect = corpus.getByRole("combobox", { name: "Sollmaterial" });
    expect(materialSelect).toHaveValue("white-19");
    expect(within(materialSelect).getByRole("option", { name: "Platinweiß · W980 · 16 mm" })).toBeInTheDocument();
    expect(within(materialSelect).getByRole("option", { name: "Platinweiß · W980 · 19 mm" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Zwischenfuge im Korpus (mm)" })).toHaveValue(4);
    expect(screen.getByRole("spinbutton", { name: "Gesamtfuge zwischen Korpussen (mm)" })).toHaveValue(3);
    expect(screen.queryByRole("heading", { name: "3. Prüfbericht" })).not.toBeInTheDocument();
    expect(axios.get).toHaveBeenCalledTimes(2);
});


it("übernimmt die PID aus dem Befund und zeigt die begründete Ausnahme nach erneuter Prüfung", async () => {
    const finding = {
        ruleId: "PART-08-L", group: "Partlist", severity: "error",
        title: "Länge gemäß Konstruktion (Boden)", object: { pid: "000004", cabinetId: 123 },
        expected: 562, actual: 570, tolerance: 0.1, hint: "Konstruktion und Partlist abgleichen.", exceptions: []
    };
    const reason = "Aufmaßreserve für den Einbau";
    const original = {
        id: "run-original", createdAt: "2026-12-11T12:00:00Z", revision: "001", engineVersion: "1.1.0",
        projectSnapshot: { title: "Küche" }, profile: newProfile(), findings: [finding], summary: { error: 1, blocking: 1 }
    };
    const updated = {
        ...original, id: "run-updated", revision: "002",
        findings: [{ ...finding, severity: "exception", originalSeverity: "error", exceptionReason: reason }],
        summary: { error: 0, exception: 1, blocking: 0 }
    };
    let currentRun = original;
    axios.get.mockImplementation(async url => ({
        data: url.endsWith("/runs/run-original") ? original : url.endsWith("/runs/run-updated") ? updated : {
            status: currentRun === original ? "failed" : "review",
            profile: currentRun.profile, run: currentRun, history: [currentRun], materials: []
        }
    }));
    axios.put.mockImplementation(async (_url, profile) => {
        updated.profile = profile;
        return { data: profile };
    });
    axios.post.mockImplementation(async () => {
        currentRun = updated;
        return { data: { id: updated.id } };
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Als Ausnahme übernehmen" }));
    const editor = screen.getByRole("group", { name: "Befund PART-08-L" });
    expect(within(editor).getByRole("textbox", { name: "PID" })).toHaveValue("000004");
    const input = within(editor).getByRole("textbox", { name: "Begründung" });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: reason } });
    fireEvent.click(screen.getByRole("button", { name: "Ausnahme speichern und erneut prüfen" }));

    expect(await screen.findByText("Erkannte Ausnahme · ursprünglich Fehler")).toBeInTheDocument();
    expect(screen.getByText(`Begründung · ${reason}`)).toBeInTheDocument();
    expect(screen.getByText(/Soll 562 · Ist 570/)).toBeInTheDocument();
    expect(axios.put).toHaveBeenCalledWith("/api/projects/project-1/preflight/profile", expect.objectContaining({
        exceptions: [{
            scope: "part", id: "000004", reason, finding: {
                ruleId: finding.ruleId, severity: "error", title: finding.title,
                object: { pid: "000004", cabinetId: "123" }, expected: 562, actual: 570
            }
        }]
    }));
    expect(axios.post).toHaveBeenCalledWith("/api/projects/project-1/preflight/runs");

    fireEvent.click(screen.getByRole("button", { name: "PDF herunterladen" }));
    expect(autoTable).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
        body: [[
            "PART-08-L / Erkannte Ausnahme · ursprünglich Fehler",
            "123 · PID 000004",
            finding.title,
            "Soll: 562\nIst: 570\nToleranz: 0.1 mm",
            `Begründung: ${reason}\n${finding.hint}`
        ]]
    }));

    fireEvent.click(screen.getByRole("button", { name: "Aktiv setzen und zur Fertigung freigeben" }));
    expect(await screen.findByText("Projekt aktiviert und im Management auf Fertigung gesetzt.")).toBeInTheDocument();
    expect(axios.post).toHaveBeenCalledWith(
        "/api/projects/project-1/preflight/runs/run-updated/release", { reason: "" }
    );
});
