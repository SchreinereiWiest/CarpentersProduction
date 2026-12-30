import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import axios from "axios";
import { describe, expect, it, vi } from "vitest";
import IntegrationPairingsPanel from "../../src/features/company-settings/panels/integrations/IntegrationPairingsPanel.jsx";

vi.mock("axios", () => ({ default: vi.fn() }));

const scopes = ["integration.capabilities.read", "integration.connection.verify"];
const config = {
  enabled: true, tenantId: "tenant-fixture", items: [],
  scopes: { delegated: scopes, machine: scopes, membership: ["identity.membership.verify"] }
};

describe("Online-Kopplungen", () => {
  it("zeigt den Einmalcode nach Ausgabe und entfernt ihn bei der Statusabfrage", async () => {
    axios.mockImplementation(async ({ method }) => method === "GET" ? { data: config } : {
      data: {
        enrollment: { code: "synthetic-once", challenge: "synthetic-challenge" },
        pairing: { id: "pairing-fixture", tenantId: "tenant-fixture", audience: "fixture", instanceId: "instance-fixture" }
      }
    });
    render(<IntegrationPairingsPanel />);
    await screen.findByText("Neue Kopplung vorbereiten");
    fireEvent.change(screen.getByLabelText("Instanz-ID"), { target: { value: "11111111-1111-4111-8111-111111111111" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Synthetischer Gateway" } });
    fireEvent.change(screen.getByLabelText("Zweck"), { target: { value: "Verbindung prüfen" } });
    fireEvent.click(screen.getByRole("button", { name: "Nur Verbindungsprüfung auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Einmalcode erzeugen" }));
    const enrollment = await screen.findByLabelText("Einmalige Kopplungsdaten");
    expect(JSON.parse(enrollment.value).code).toBe("synthetic-once");
    fireEvent.click(await screen.findByRole("button", { name: "Status aktualisieren" }));
    expect(screen.queryByLabelText("Einmalige Kopplungsdaten")).toBeNull();
  });

  it("gibt die Kopplung erst nach Eingabe des beobachteten Fingerprints frei", async () => {
    const fingerprint = "a".repeat(64);
    const row = { id: "pairing-fixture", status: "claimed", target: "harness", name: "Synthetischer Gateway",
      version: 3, clientFingerprint: fingerprint, mode: "delegated", scopes };
    axios.mockClear();
    axios.mockImplementation(async () => ({ data: { ...config, items: [row] } }));
    render(<IntegrationPairingsPanel />);
    const approve = await screen.findByRole("button", { name: "Kopplung freigeben" });
    expect(approve.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/SHA-256-Fingerprint/), { target: { value: fingerprint } });
    expect(approve.disabled).toBe(false);
    fireEvent.click(approve);
    await waitFor(() => expect(axios).toHaveBeenCalledWith(expect.objectContaining({
      url: "/api/settings/integrations/pairings/pairing-fixture/approve", method: "POST",
      data: { version: 3, fingerprint }
    })));
  });
});
