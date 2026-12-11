import { render, screen } from "@testing-library/react";
import axios from "axios";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";
import ProjectPreflightPage from "../../src/features/projects/preflight/ProjectPreflightPage.jsx";

vi.mock("axios", () => ({ default: { get: vi.fn() } }));
vi.mock("../../src/shared/components/sideBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/components/projectBar.jsx", () => ({ default: () => null }));
vi.mock("../../src/shared/offline/local-projects.js", () => ({ getLocalProject: async () => null }));

it("öffnet das Prüfprotokoll für ein Projekt ohne Prüfläufe", async () => {
    axios.get.mockResolvedValue({
        data: {
            status: "needsProfile",
            profile: null,
            run: null,
            history: [],
            materials: [],
            projectTitle: "Küche"
        }
    });

    render(
        <MemoryRouter initialEntries={["/Projects/Preflight/project-1"]}>
            <Routes>
                <Route path="/Projects/Preflight/:projectId" element={<ProjectPreflightPage />} />
            </Routes>
        </MemoryRouter>
    );

    expect(await screen.findByText("Noch keine Prüfläufe gespeichert.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Soll-Profil speichern" })).toBeEnabled();
    expect(screen.queryByRole("heading", { name: "3. Prüfbericht" })).not.toBeInTheDocument();
    expect(axios.get).toHaveBeenCalledTimes(1);
});
