export const preflightStatuses = {
  needsProfile: ["Soll-Profil fehlt", "Korpus- und Frontmaterial sowie das Fugenmaß festlegen.", "neutral"],
  unverified: ["Prüfung erforderlich", "Den gespeicherten Projektstand prüfen.", "neutral"],
  stale: ["Prüfung veraltet", "Der Projektstand hat sich geändert. Eine neue Prüfung ist erforderlich.", "warning"],
  failed: ["Freigabe gesperrt", "Sperrende Befunde beheben und erneut prüfen.", "danger"],
  review: ["Geprüft · Freigabe offen", "Die Freigabe setzt das Projekt auf Aktiv und im Management auf Fertigung.", "warning"],
  released: ["Für die Fertigung freigegeben", "Die Freigabe gilt für den aktuell gespeicherten Projektstand.", "success"]
};
