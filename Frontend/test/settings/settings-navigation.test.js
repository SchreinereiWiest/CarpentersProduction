import { describe, expect, it } from "vitest";
import { allowedSettings, resolveSettingsPage, searchSettings } from "../../src/features/company-settings/settingsRegistry.js";

const admin = { role: "admin", features: ["work-preparation", "business-management", "calculation", "shop", "crm"] };

describe("Settings-Center", () => {
  it("verteilt die bestehenden Einstellungen auf sechs Kategorien", () => {
    expect(allowedSettings(admin).map(group => group.id)).toEqual([
      "personal", "company", "production", "office", "integrations", "system"
    ]);
  });

  it.each([
    ["section=userInterface&uitab=home", "dashboard"],
    ["section=userInterface&uitab=workspace", "workspace"],
    ["section=userInterface&uitab=measurement", "measurement"],
    ["section=users", "users"], ["section=cache", "offline"], ["section=storage", "files-backups"],
    ["section=project", "cabinet"], ["section=project&tab=functions", "function-presets"],
    ["section=cnc&tab=eticket", "labels"], ["section=cnc&tab=postprocessors", "postprocessors"],
    ["section=programSettings", "license"], ["section=advanced&tab=ai", "ai"],
    ["section=advanced&tab=estimation", "estimation"], ["section=advanced&tab=hourlyRates", "management-rates"],
    ["section=advanced&tab=company", "branding"], ["section=advanced&tab=management", "management"],
    ["section=advanced&tab=documents", "paperless"],
    ["section=advanced&tab=contactHistory", "mail"], ["section=advanced&tab=shop", "shop"],
    ["section=advanced&tab=reset", "reset"], ["setting=document-templates", "document-templates"]
  ])("ordnet den Link %s der Seite %s zu", (query, id) => {
    expect(resolveSettingsPage(new URLSearchParams(query), admin).id).toBe(id);
  });

  it.each(["user", "manager"])("filtert Menüs, Suche und direkte Admin-Links für %s", role => {
    const user = { ...admin, role };
    expect(allowedSettings(user).map(group => group.id)).toEqual(["personal"]);
    expect(resolveSettingsPage(new URLSearchParams("section=advanced&tab=reset"), user).id).toBe("dashboard");
    expect(resolveSettingsPage(new URLSearchParams("section=cache"), user).id).toBe("offline");
    expect(searchSettings(allowedSettings(user), "garage")).toEqual([]);
  });

  it("nimmt nur freigeschaltete Module in die Suche und die direkte Navigation auf", () => {
    const user = { role: "admin", features: ["calculation"] };
    expect(searchSettings(allowedSettings(user), "datanorm")).toEqual([]);
    expect(resolveSettingsPage(new URLSearchParams("setting=postprocessors"), user).id).toBe("appearance");
    expect(resolveSettingsPage(new URLSearchParams("section=advanced&tab=hourlyRates"), user).id).toBe("hourly-rates");
    expect(searchSettings(allowedSettings(user), "stundenschatzung").map(item => item.id)).toEqual(["estimation"]);
  });
});
