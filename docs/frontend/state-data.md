# State, API und Cache

## Zustandsarten

| Ebene | Inhalt | Lebensdauer |
|---|---|---|
| `AppContext` | Sidebar-Zustand und `projectRoute` | bis zum Reload |
| `AuthContext` | aktuelle Identität und Ladezustand | bis zum Reload; Quelle ist `/api/auth/me` |
| Komponenten-State | Formulare, Auswahl, Editor-, Kamera- und Modalzustände | Lebensdauer der Seite/Komponente |
| Custom Hooks | Unternehmenssettings und Mitarbeiterkalender | Lebensdauer der konsumierenden Seite |
| IndexedDB | Projektdateien und globale Settings | browserpersistent bis zur Invalidierung/Expiration |

## API-Helfer

`downloadFile(path)` lädt zunächst die Metadatenantwort des Backends. Bei `exists: true` lädt es die JSON-Datei anschließend über die signierte Garage-URL. `uploadJSONFile(path,data)` sendet JSON mit Axios.

Direkte Axios-Aufrufe werden für Stammdaten, Material, Zeiten, Dateien und Archive verwendet. Download-URLs von Garage werden mit `fetch` gelesen. Da alle Backend-Aufrufe relative `/api`-Pfade verwenden, sendet der Browser Session- und CSRF-Cookies gleichursprünglich.

## Cache-Lesepfad

Projektdateien wie `list`, `cabinet` und `nesting` sowie globale Einstellungsdateien werden zuerst in IndexedDB gelesen. Dort sind bestätigte Cache-Stände für fünf Minuten gültig. Bei fehlenden, abgelaufenen oder als veraltet markierten Dateien wartet der Lesezugriff auf die Versionsprüfung. Der Dateiinhalt wird nur bei fehlendem Cache-Stand oder abweichender Version geladen. Parallele Lesezugriffe derselben Datei teilen sich den Abruf.

`uploadProjectFile` und `uploadGlobalFile` schließen zuerst den Schreibvorgang in IndexedDB ab. Nachfolgende Ansichten erhalten diesen lokalen Stand, während die Warteschlange ihn zum Server überträgt. Beim Projektexport wartet die Anwendung auf die Synchronisierung, weil der Server das Archiv erstellt.

Der Cache prüft aktive Dateien alle fünf Minuten. Serverereignisse markieren betroffene Dateien als veraltet und stoßen die Prüfung früher an. Eine laufende Serveraktualisierung übernimmt ihren Inhalt nur, wenn der Cache-Eintrag inzwischen unverändert geblieben ist. Offline stehen lokale Änderungen und die zuletzt bestätigten, aktuell nicht als veraltet bekannten Dateien zur Verfügung.

## Invalidierung

- `invalidateProjectFile`: genau eine Projektdatei entfernen.
- `invalidateProject`: alle Einträge einer Projekt-ID per Cursor entfernen.
- `invalidateAllProjects`: Projektdateien und Projektanhänge entfernen.
- `invalidateGlobalFile`: genau eine globale Datei entfernen.

Projektkeys besitzen das Format `project:{projectId}:{file}`, globale Keys `global:{file}`. JSON-Lesezugriffe verwenden IndexedDB auch über Tabgrenzen hinweg.

## Unternehmenssettings

`companySettings.js` liefert robuste Defaults für Arbeitszeit, Pausen und Tätigkeitsarten. `normalizeCompanySettings` ergänzt fehlende Werte, `createWorkBlocks` teilt den Arbeitstag entlang der Pausen, und `useCompanySettings` lädt die Einstellungen beim Mounten mit Default-Fallback. Für User und Manager überlagert `loadCompanySettings()` die firmenweiten Werte mit den erlaubten persönlichen UI-Präferenzen ihrer TenantMembership. Firmenstruktur, Arbeitszeiten und DMS-Tags bleiben davon unberührt.

Persönliche Cache-Einstellungen werden ebenfalls in der TenantMembership gespeichert. Der eigentliche Offline-Datenbestand, Aktivzustand und die Cachebereinigung bleiben gerätebezogen in LocalStorage beziehungsweise IndexedDB. Administratoren behalten die globale Cachekonfiguration.

## Kalenderzustand

`useEmployeeCalendar` koordiniert Benutzer, Woche, Zeitslots, offene Einträge, Drag/Drop und Editierdialoge. Die Hilfsmodule laden Wochen-JSON und Tagesdaten, ordnen freie Slots zu, validieren Splits und speichern geänderte beziehungsweise neu erzeugte Zeitsegmente wieder im Backend.

Im Firmenkalender sind neue Termine rollenunabhängig für alle Firmenmitglieder sichtbar. Das explizite Feld `isPrivate` beschränkt einen Termin auf seinen Eigentümer; nur dieser kann einen persönlichen Termin bearbeiten. Beim Datenbank-Upgrade bleiben bereits vorhandene persönliche Termine privat. Automatisch erzeugte Einträge `company-closed` sind immer firmenweit sichtbar.

