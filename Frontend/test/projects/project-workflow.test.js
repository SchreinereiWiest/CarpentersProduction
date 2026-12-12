import { describe, expect, it } from "vitest";
import { describeProjectWorkflow } from "../../src/features/projects/project-workflow.js";

describe("Projektarbeitszentrale", () => {
  const project = { status: "active" };

  it("unterscheidet leere, vorhandene und nicht verfügbare Daten", () => {
    const { steps, next } = describeProjectWorkflow(project, {
      measurement: { objects: [{ id: "measurement" }] },
      parts: [],
      production: null
    }, null);
    expect(steps.map(step => step.status)).toEqual([
      "In Bearbeitung", "Nicht verfügbar", "Keine Daten", "Nicht verfügbar", "Keine Daten"
    ]);
    expect(next.path).toBe("Aufmas");
  });

  it("empfiehlt bei vorhandenem Prüfprotokoll den richtigen nächsten Schritt", () => {
    const data = { measurement: { completed: true }, cabinet: [{}], parts: [{}], production: [] };
    const stale = describeProjectWorkflow(project, data, "stale");
    const release = describeProjectWorkflow(project, data, "released");
    expect(stale.next.path).toBe("Preflight");
    expect(stale.steps.find(step => step.path === "Preflight").tone).toBe("warning");
    expect(release.next.path).toBe("Nesting");
    expect(release.steps.find(step => step.path === "Preflight").status).toBe("Für die Fertigung freigegeben");
  });

  it("schlägt kein Werkzeug für ein Archivprojekt oder bei fehlenden Daten vor", () => {
    expect(describeProjectWorkflow({ status: "archive" }, { measurement: null }, "unverified").next).toBeUndefined();
    expect(describeProjectWorkflow(project, {}, null).next).toBeUndefined();
  });
});
