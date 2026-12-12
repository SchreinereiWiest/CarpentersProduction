# React + Vite

## Themes

Dark und Light Mode werden zentral unter `src/app/theme/` verwaltet:

- `theme.css` enthält alle Farb-Tokens und die Kompatibilitätszuordnung für bestehende Tailwind-Gray-Klassen.
- `theme.js` verwaltet gültige Theme-IDs sowie die lokale Persistenz.
- `ThemeProvider.jsx` stellt das aktive Theme in React bereit.

Neue Oberflächen sollten bevorzugt die `--theme-*` Variablen oder die
`theme-*` Hilfsklassen verwenden. Die Theme-Auswahl befindet sich unter
Firmeneinstellungen → Benutzeroberfläche und wird pro Browser gespeichert.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.


Prisma config:

backend: 
npx prisma generate
npx prisma db push

node src/scripts/createAdmin.js

Garage: ubuntu terminal remote
list all files: 
aws s3 ls s3://carpenters-storage/projects/   --endpoint-url http://10.10.100.52

delete all project files:
aws s3 rm s3://carpenters-storage/projects/ \
  --recursive \
  --endpoint-url http://10.10.100.52

## Tastenkürzel zum Bearbeiten

Im aktiven Arbeitsfeld speichert **Strg+S** mit derselben Aktion wie der zugehörige
Speichern-Button. **Strg+Z** macht eine lokale Bearbeitungsaktion rückgängig,
**Strg+Y** oder **Strg+Umschalt+Z** stellt sie wieder her. In Textfeldern übernimmt
der Browser die Text-Historie. Unter **Firmeneinstellungen → Benutzeroberfläche
→ Tastatur** lassen sich die Kürzel ändern. **Strg+Enter** bleibt das separate
Kürzel zum Anwenden.

### Einen Editor oder ein Formular anbinden

- `useEditorCommands({ scopeRef, page, save, undo, redo, canUndo, canRedo, isSaving })`
  registriert den DOM-Bereich beim Mount. `page: true` erlaubt die Ausführung
  auch ohne Fokus im Editor. Geöffnete Dialoge müssen ein natives `dialog` oder
  `role="dialog"` verwenden, damit die Seite im Hintergrund keine Befehle erhält.
- `useEditorForm` bindet ein Formular über ein Ref an. Der sichere Submit-Button
  trägt `data-editor-save`. Die native Formularvalidierung läuft über
  `requestSubmit`. Freigaben, Statuswechsel und andere endgültige Aktionen
  brauchen ihre eigenen expliziten Schaltflächen.
- `useEditorHistory` hält bis zu 80 unveränderliche Zustände per Referenz.
  Gemeinsame Änderungen in einem React-Ereignis bilden mit `captureProps`
  einen Schritt. Für eigene Gesten lässt sich einmal pro Geste eine Gruppen-ID
  an `commit` übergeben. `reset` setzt die Grenze beim Laden eines Datensatzes.
  Beim Speichern bleibt der Verlauf erhalten. Behalte dafür die tatsächlich
  gespeicherte Revision getrennt vom aktuellen Formularzustand.

## Oberflächen der Arbeitsbereiche

- Seitenköpfe, Rücklinks, Leerzustände und Statusanzeigen kommen aus
  `shared/components/ui/WorkspaceUi.jsx`. Für Aktionen auf demselben Datensatz
  bleiben bestehende Links und Dialoge die gemeinsame Quelle, etwa
  `WorkAssignmentModal`, `PaperlessDocumentViewer` und der Belegeditor.
- `theme.css` verwendet den vorhandenen Theme-Akzent für Primäraktionen, Links
  und die aktive Navigation. `--ui-success`, `--ui-warning` und `--ui-danger`
  stehen für fachlichen Erfolg, Handlungsbedarf und Fehler oder Löschaktionen.
  Neutrale Zustände verwenden die vorhandenen Text- und Rahmenfarben.
- Die Farbprüfung umfasste insbesondere `sky` und `blue` bei Links und Toolbar-Aktionen,
  `violet` bei CRM- und Paperless-Funktionen sowie `emerald` bei Belegaktionen.
  Die Arbeitsbereiche übernehmen gemeinsame Klassen schrittweise. Fachliche
  Warnfarben und Farben auf der druckbaren Dokumentfläche behalten ihre Bedeutung.
- `ui-button ui-button--primary` markiert die wichtigste Aktion. Weitere Aktionen
  verwenden `ui-button`, Löschaktionen zusätzlich `ui-button--danger`.
  Editoren zeigen den Speichervorgang und ungespeicherte Änderungen als Text.
  `useEditorForm` und `useEditorCommands` binden die vorhandenen Shortcuts an
  denselben Speichervorgang. Festsetzen, Freigeben und PDF-Ausgabe werden weiterhin
  über ihre eigenen Aktionen ausgelöst.
- `WorkspaceDialog` verwendet einen nativen modalen Dialog mit Escape und
  Fokusrückgabe. `ConfirmDialog` setzt „Abbrechen“ vor die bestätigende Aktion.
  Listen verwenden beschriftete Filter und Links auf die Originaldatensätze
  sowie unterscheidbare Lade-, Fehler- und Leerzustände.
- Die Projektleiste bleibt kompakt und horizontal scrollbar. Die Projekt- und
  Kontaktübersichten verwenden die verfügbare Breite im jeweiligen Arbeitsfeld.
  `MobileWorkspaceGuard` schützt komplexe Produktionseditoren im schmalen
  Hauptfenster. Eingebettete Desktop-Arbeitsfelder behalten ihre Projektnavigation.
  Die gesonderte Projekt-Druckvorschau nutzt denselben Manifest- und PDF-Workflow
  wie das Aufmaß-Exposé und ist auch auf schmalen Bildschirmen zugänglich.
- Ein späterer globaler Schnellwechsel benötigt eine berechtigungsgeprüfte
  Suche über die betroffenen Entitäten, Ergebnislimits und stabile Links auf die
  vorhandenen Datensätze. Die Kontakt- und Projektfilter arbeiten bereits mit
  den jeweiligen Listenquellen.

### Erweiterungspunkte für Serienbriefe nach #199

- Die Kontaktliste ist der Einstieg für eine spätere Empfängerauswahl. Filter
  und Seitennummer stehen in der URL. Die Auswahl sollte über Kontakt-IDs und
  anschließend über explizit gewählte bestehende Adress-IDs erfolgen.
- Die Kontaktübersicht zeigt Person, Firma und alle vorhandenen Adressen.
  „Adresse bearbeiten“ übergibt die jeweilige Adress-ID an das vorhandene
  Kontaktformular. Das aktuelle Schema definiert keine Anrede, Postadresse
  oder Lieferadresse als eigene Kategorie.
- Eine spätere Aktion im Bereich „Dokumente & Belege“ kann die gewählte
  Empfängerliste an Briefvorlage, Vorschau und PDF-Ausgabe übergeben. Dabei sind
  Zugriffsrechte, Auswahl und zulässiger Verwendungszweck serverseitig zu
  prüfen. Das Newsletter-Feld dokumentiert ausschließlich den Newsletter-Status.
