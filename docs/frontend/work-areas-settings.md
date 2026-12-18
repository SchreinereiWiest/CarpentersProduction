# Arbeitsbereiche und Einstellungen

Umsetzung zu [#227](https://github.com/SchreinereiWiest/CarpentersProduction/issues/227), [#228](https://github.com/SchreinereiWiest/CarpentersProduction/issues/228), [#229](https://github.com/SchreinereiWiest/CarpentersProduction/issues/229), [#230](https://github.com/SchreinereiWiest/CarpentersProduction/issues/230) und [#231](https://github.com/SchreinereiWiest/CarpentersProduction/issues/231).

## Navigation

```text
Vorher
Sidebar
  Home · Projekte · Lager · Einkauf · Management · Dokumente · Kontakte
  Kalender · Mitarbeiter · Einstellungen · Benutzer
Einstellungen
  Hauptreiter → Advanced-Unterreiter → ggf. Formularreiter

Nachher
Sidebar
  Home
  Büro               → Management · Aufgaben & Zuweisungen · Dokumente · Kontakte
  Arbeitsvorbereitung → Projekte · Lager · Einkauf
  Fertigung          → Projekte
  Kalender · Mitarbeiter · Meine Aufträge
  Einstellungen · Benutzer · Einklappen · Vollbild
Einstellungen
  Suche oder Kategorie → Unterseite mit Geltungsbereich
```

Ein Klick auf einen Arbeitsbereich öffnet seine Startseite und die Modulgruppe. Bei globalen Seiten bleibt der zuletzt geöffnete Bereich sichtbar. Die Präferenz gilt pro Benutzer, Mandant und Browsertab. Eindeutige Routen haben Vorrang. Bei einem direkten Projektlink ohne Bereichsvorgabe entscheidet die zuletzt benutzte zulässige Projektgruppe, danach AV. Beide Projektgruppen führen zu `/Projects` mit unterschiedlichem Navigationskontext. Die Project Bar ist weiterhin der direkte Zugang zu den Werkzeugen im Projekt.

Single, Split und Grid nutzen dieselbe Navigation. In Split und Grid öffnet die Sidebar Links im aktiven Arbeitsfeld. Der Modulbereich scrollt unabhängig von den globalen Links und der Fußgruppe. Die Einstellungen passen ihr internes Menü an die Breite des Inhalts an, auch innerhalb eines Arbeitsfelds.

## Datenquellen und Berechtigungen

| Ansicht | Quelle und Verhalten |
|---|---|
| Arbeitsvorbereitung · `/Arbeitsvorbereitung` | Vorhandene Projektliste mit den betrieblichen Arbeitsphasen Eingang, Planung und Freigabe. Die Liste sortiert nach Projektänderung. Einkaufsvorschau aus `/api/dashboard` für Admins mit Shop-Modul. Die Lagerkarte führt zum operativen Lager. Eine belastbare projektübergreifende Fehlmengenzahl steht in den Quellen für diese Übersicht nicht zur Verfügung. |
| Büro · `/Buero` | Teamaufträge aus `/api/work-assignments`. Bei aktiviertem Management zeigt `/api/management/office/overview` zusätzlich Büroaufträge, Eingangsbelege, überfällige Zahlungen und geplante Ausgaben. Die Kennzahlen und Schnelllinks führen zu den passenden Listen. Die vorhandene Management-Seite `/Management/Office` heißt im Menü „Büroarbeiten“. |
| Aufgaben · `/Buero/Auftraege` und `/Aufgaben` | Die zentrale Teamansicht und „Meine Aufträge“ verwenden dieselben Datensätze und den vorhandenen Auftragseditor. Die Teamansicht verwendet die bestehende API-Zugriffsregel und schließt private Aufgaben aus. Der Bereichsfilter verwendet `isOffice`. Beleg- und Projektbezug bleiben als eigene Filter verfügbar. |
| Fertigung · `/Fertigung` | Aktive Projekte und Projekte in Fertigungs- oder Montagephasen aus derselben Projektliste. Nach Projektwahl stammt der technische Stand aus `/api/projects/:id/preflight`. Die vorhandenen Links zu Anlagen, Prüfprotokoll, Nesting, Zuschnitt, CNC und Stückliste öffnen das gewählte Projekt. Ohne belastbare Angabe zum letzten Editor führt der Projektname zur Projektübersicht. |

Die Sidebar übernimmt die Rollenhierarchie und Modulfreigaben des bestehenden Routers. Die Projektauswahl nutzt für Mitarbeitende den vorhandenen Endpunkt für aktive Projekte. Die API verknüpft die neuen Auftragsfilter mit der bisherigen Sichtbarkeitsregel und prüft beim Projektfilter auch den Projektzugriff.

## Alte Einstellungen und ihre neuen Adressen

Die neuen Adressen verwenden `/CompanySettings?setting=<ID>`. Die Tabelle nennt die IDs. Alte `section`-, `tab`- und `uitab`-Parameter werden im gleichen Router aufgelöst. Unter den persönlichen Einstellungen stehen berechtigte UI- und Cache-Seiten auch ohne Admin-Rolle bereit. Ein unzulässiger Link öffnet für Admins „Darstellung & Theme“ und für andere Benutzer „Startseite“.

| Bisheriges Ziel | Neue Kategorie und Seiten-ID | Panel und vorhandene Speicherung bzw. Aktion |
|---|---|---|
| `section=userInterface`, `uitab=home` | Persönlich & Oberfläche · `dashboard` | `userInterfaceSettingsPanel`. Lokale Modulreihenfolge und Sichtbarkeit. Dokument-Tags können Admins lokal überschreiben. |
| `section=userInterface&uitab=general` | Persönlich & Oberfläche · `appearance` | `userInterfaceSettingsPanel`. Theme lokal im Browser. |
| `section=userInterface`, `uitab=workspace\|keybindings\|measurement` | Persönlich & Oberfläche · `workspace`, `keyboard`, `measurement` | `userInterfaceSettingsPanel`. Änderungen im Browser für das aktuelle Konto und den aktuellen Mandanten. Online-Werte dienen als Vorgabe. |
| `section=users` | Unternehmen & Benutzer · `users` | `userSettingsPanel`. Konten, Rollen, Zugriffsrechte, Passwort und bestehende Benutzeraktionen. Admin. |
| `section=cache` | Persönlich & Oberfläche · `offline` | `cacheSettingsPanel`. Firmenweite bzw. persönliche Cache-Vorgaben und lokale Offline-Projekte. Cache leeren mit Bestätigung. |
| `section=storage` | System & Erweitert · `files-backups` | `storageSettingsPanel`. Garage-Dateien, Diagnose, Voll- und Datenbankbackup, Wiederherstellen und Löschen. Admin mit AV-Modul, bestehende Systemberechtigungen. |
| `section=project`, ggf. `tab=standard\|presets\|functions` | AV & Fertigung · `cabinet`, `cabinet-presets`, `function-presets` | `cabinetSettingsPanel`. Firmenweite Korpus-, Stücklisten- und Funktionsvorgaben einschließlich Presets und vorhandener Import-/Exportfunktionen. Admin mit AV-Modul. |
| `section=cnc`, ggf. `tab=machining\|postprocessors\|eticket` | AV & Fertigung · `machining`, `labels`. Integrationen · `postprocessors` | `cncSettingsPanel` und `EticketSettingsPanel`. Firmenweite Maschinen- und Etikettenvorgaben, Postprozessoren und Testdruck. Admin mit AV-Modul. |
| `section=programSettings` | System & Erweitert · `license` | `programSettingsPanel`. Lizenzstatus, Modulübersicht und Lizenzaktivierung. Admin. |
| `section=advanced&tab=estimation` | Büro & Kalkulation · `estimation` | `estimationSettingsPanel`. Firmenweite Schätzparameter, Snapshots und manuelle Nachkalkulationen. Admin mit Kalkulationsmodul. |
| `section=advanced&tab=hourlyRates` | Büro & Kalkulation · `hourly-rates` bzw. `management-rates` | `hourlyRatesSettingsPanel` für Kalkulation ohne Management, ansonsten der bestehende Editor unter `/Management/Rates`. Jahresbezogene Unternehmenswerte. Admin. |
| `section=advanced&tab=ai` | Integrationen · `ai` | `aiSettingsPanel`. Anbieter, Modelle, Ollama und separate serverseitige Zugangsdatenverwaltung. Admin mit AV-Modul. |
| `section=advanced&tab=company` | Unternehmen & Benutzer · `branding`, `working-time`, `activities` | `companySettingsPanel`. Firmenlogo, Arbeitszeiten, Pausen, Kalender-Sonderregeln und Tätigkeitsarten. Admin. |
| `section=advanced&tab=management` | Büro & Kalkulation · `management` | `managementSettingsPanel`. Firmenweite Arbeitsphasen und Jahreszieltypen. Admin mit Management-Modul. |
| `section=advanced&tab=documents` | Integrationen · `paperless`. Büro & Kalkulation · `document-templates` | `paperlessSettingsPanel` für Verbindung, Ordner, Test und Secrets. `DocumentTemplateSettingsSection` verwaltet die kaufmännischen Layouts samt Standardvorlagen. Admin. |
| `section=advanced&tab=contactHistory` | Integrationen · `mail`, `telephony` | `contactHistorySettingsPanel` für IMAP, Verbindungstest, Abruf und FreePBX/Asterisk. Kennwörter und Secrets bleiben in den bestehenden Integrationsendpunkten. Admin mit CRM-Modul. |
| `section=advanced&tab=shop` | AV & Fertigung · `shop`. Integrationen · `shop-imports` | `shopSettingsPanel`. Firmenweite Einkaufsstammdaten inklusive Lieferanten, Hersteller-Websites, Kanten und Legrabox. Technische Importanbindungen bleiben in derselben Shopverwaltung. Admin mit Shop-Modul. |
| `section=advanced&tab=reset` | System & Erweitert · `reset` | `resetSettingsPanel`. Geschützte Rückkehr zur Neueinrichtung mit bestehender Bestätigung. Admin. |

Die bereits eingebetteten Formulare aus dem Onboarding verwenden weiterhin ihre vorhandenen Abschnitte. Die geführte Hilfe verwendet weiterhin den globalen Sidebar-Selektor. Ihre Linkbeschreibungen spiegeln die Arbeitsbereiche wider.

Die Skalierung in „Fensterlayout“ passt die effektive Breite und Höhe an. Bei 80 % stehen aus 800 × 620 px beispielsweise 960 × 744 px für die Layout-Berechnung zur Verfügung. Beim Speichern überschreiben nur lokal geänderte Oberflächenwerte die Online-Vorgaben.

## Geänderte Bereiche

- `Frontend/src/shared/components/sideBar.jsx`, `SidebarIcon.jsx`, `shared/workspace/work-areas.js`, `WorkspaceRoot.jsx`, `app/router.jsx` und die Styles für Sidebar und Einstellungen.
- `Frontend/src/features/work-areas/` für die drei Startseiten. Projektübersicht, Einkauf, Dashboard, Management und geführte Hilfe für die vorhandenen Ziellisten und Navigation. Bei schmaler Breite sitzt die Hilfe oberhalb der Navigationsleiste.
- `Frontend/src/features/assignments/` und `Backend/src/modules/assignments/work-assignment.controller.js` für Auftragsansichten, URL-Filter und Kennzahlen.
- `Frontend/src/features/company-settings/`, `shared/workspace/editor-history.js` und `main.jsx` für Registrierung, neue Einstellungsnavigation, vorhandene Panels und Schutz von Entwürfen. Die alten Settings-Tab-Komponenten und -Konfigurationen entfallen.
- Frontend-Tests für Arbeitsbereichsnavigation und Settings-Links sowie Backend-Tests für Sichtbarkeit und Auftragsfilter.

## Prüfung

- Frontend-Build erfolgreich, 550 Tests in 130 Testdateien bestanden. Die Build-Hinweise zu Bundle-Größe und PDF-Imports bestehen weiter.
- Die Backend-Tests für Authentifizierung, Aufträge und neue Auftragsfilter bestanden.
- Chrome mit Beispieldaten für Desktop, 1280 × 420, Touch bei 1024 × 768 und 390 × 844 sowie Split und Grid. Geprüft wurden Routen, Filter, Tastaturbedienung, Rollen, alte Links, Reload und Schutz ungespeicherter Einstellungen per Link und Browser-Zurück.
- Die Auftragsprüfung legte einen Projektauftrag an, wies ihn neu zu, kommentierte ihn und öffnete ihn mit demselben Kommentar unter „Meine Aufträge“. Die Schreibvorgänge liefen gegen eine lokale Testantwort.

Backup, Wiederherstellung, Reset und externe Integrationstests bleiben über die vorhandenen API-Verträge und Berechtigungen erreichbar. Die Browserprüfung deckt die Navigation und vorhandene Formulare mit lokalen Testantworten ab. Die Geräteansichten und ihr Prüfprotokoll stehen unter [Smartphone und Fertigungs-Tablets](mobile-support.md).
