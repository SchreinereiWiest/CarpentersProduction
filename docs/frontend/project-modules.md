# Projektmodule

## Korpuskonfigurator

Der `CabinetEditor` ist der zentrale Editor für ein oder mehrere Möbelkorpusse. Er lädt Materialien, Projekt-/Kundendaten, Korpus- und CNC-Einstellungen sowie vorhandene `cabinet.json`-/`list.json`-Daten. Der lokale State enthält aktive Auswahl, Ansicht, Split-Spezifikationen, Presets, Speicherstatus und den gesamten Korpusbaum.

### Verarbeitungskette

1. Korpusgrunddaten und Innen-/Frontsektionen erzeugen oder laden.
2. Sektionen teilen, zusammenführen und mit Funktionen wie Fachboden oder Legrabox versehen.
3. Fronten aus dem Sektionsbaum ableiten und editieren.
4. `buildPartList` erzeugt geometrische Teile, Kanten, Materialien und Beschläge.
5. `compileCnc` ergänzt CNC-Operationen anhand Korpus-, Sektions- und Verbinderlogik.
6. `saveCabinetProject` gleicht die Teileliste mit den gespeicherten manuellen Änderungen ab und speichert Liste und Korpusdaten.

Die UI ist in Sidebar, Eigenschaftspanels und SVG-Viewport getrennt. View-Layer zeichnen Raster, Korpus, Innenleben, Fronten und Bemaßung unabhängig voneinander.

## Teileliste

Die Projekt-Partlist verwaltet Gruppen und Bauteile in `list.json`. Gruppen haben eine Typkennung und können leer sein. Bauteilmengen werden als Gesamtstückzahlen gespeichert. Eine Änderung der Gruppenanzahl skaliert vorhandene Bauteilmengen einmal. `processContent` verarbeitet ausschließlich rohe CAD-Eingaben. `createPartsListPDF` erzeugt die Druckansicht.

`reconcilePartList` übernimmt beim bewussten Update aus Cabinet oder CAD die neuen Quelldaten. Festgesetzte Bauteile behalten ihre manuell gespeicherten Werte und ihre PID. Verschiebungen und Löschungen generierter Positionen bleiben wirksam. Wenn sich die Quelle festgesetzter Zeilen ändert oder sie fehlt, zeigt die Oberfläche die betroffenen Positionen an. Über die bestätigte Aktion „Vollständig überschreiben“ im Cabinet-Editor lässt sich die komplette Cabinet-Liste neu erzeugen.

Weiter und Überspringen öffnen einen browserlokalen Teilelistenentwurf. Beim bestätigten Speichern wird ein Projekt mit derselben Entwurfs-ID angelegt, damit eine Wiederholung nach einem Fehler dasselbe Projekt fortsetzt. Die Werkzeuge Nesting und Zuschnitt zeigen Abweichungen zur gespeicherten Teileliste an und erhalten das vorhandene Layout.

## CAD

`cadParser.js` wandelt importierte CAD-JSON-Werte in die interne Parent-/Board-Struktur um. `cadLoader.js` lädt Dateimetadaten und signierte Inhalte. `cad.jsx` rendert GLB-Modelle oder Board-Geometrien und hält die aktuelle Auswahl für das Editorpanel.

## Nesting

Die Nesting-Pipeline verarbeitet die Teileliste zu Platten und Streifen:

1. `createPlateList` übernimmt Maße, Menge, Material und Kanten.
2. `findStorageMaterial` ordnet Lagerplatten nach Materialnummer und Stärke zu.
3. `calculateNesting` gruppiert kompatible Teile und delegiert an die Platzierungsalgorithmen.
4. `createStrips`, `nestPlates2D`, `nestStrips` und `nestWithRemainingPlates` erzeugen Kandidaten und Plattenpläne.
5. Manuelle Funktionen prüfen, konfigurieren und verschieben Streifen ohne Überlappung.
6. `NestingScene` visualisiert Platten, Teile, Freiräume, Schnitte und Drag-Interaktionen.

`nestPlates2D` bewertet Reihenfolgen und freie Rechtecke deterministisch anhand Flächennutzung, Schnittmetriken und Restflächen. Die Ergebnisdaten werden als `nesting.json` projektbezogen gecacht und gespeichert.

## Fertigung → Praxis

Praxis-Vorgänge sind unter `/Fertigung/Praxis` erreichbar und haben eine eigene Historie. Der Modus steht als `mode=nesting` oder `mode=cut` im Link. Der Bauteileditor verwendet dieselbe Part List wie im Projekt. In der Schnelleingabe führt Enter von Länge über Breite und Dicke zur Menge. „Hinzufügen und weiter“ übernimmt das zuletzt ausgewählte Plattenmaterial für den Folgeeintrag.

Alle Mitglieder desselben Mandanten mit dem Feature `work-preparation` und einer aktiven Anwendungsrolle dürfen die gemeinsamen Vorgänge öffnen, bearbeiten und ausdrücklich löschen. Die API unter `/api/praxis` speichert Teileliste, Nesting, Einstellungen und Fertigmarkierungen atomar in PostgreSQL. Die Migration aktiviert die Mandantenprüfung per Row-Level Security. Jeder Schreib- oder Löschvorgang braucht die aktuelle Revision. Bei einem Konflikt lässt sich der Serverstand erneut laden.

Bauteile werden beim Bestätigen des Dialogs gespeichert. Änderungen am Nesting-Layout und an den Einstellungen werden über „Speichern“ bestätigt. Eine Teilelistenänderung markiert die vorhandene Belegung als veraltet. Die gespeicherte Anordnung wird erst bei ausdrücklicher Neuberechnung ersetzt. Etiketten und Fertigmeldungen setzen eine aktuelle, vollständig platzierte Belegung voraus. Ein Praxis-QR-Code öffnet das Bauteil im gespeicherten Cut-Modus.

## Zuschnitt

`CutScene` zeigt den aktuell abzuarbeitenden Plattenstapel. Teile lassen sich auswählen und als erledigt markieren; Kamera und Geometrien werden auf Plattenmaß angepasst. Eingangsdaten sind die gespeicherten Nesting-Ergebnisse.

## CNC-Editor

`groupCncParts` fasst geometrisch und programmatisch identische Teile zusammen. Die Signatur berücksichtigt Abmessungen, Material und normalisierte CNC-Operationen. `CncViewport` zeichnet Teilkontur, Operationen und Maße für Fläche A oder B; Sidebars verwalten Gruppen-, Teil- und Operationsauswahl.

Unterstützte Darstellungen sind Bohren, Nuten, Fräsen, Fachboden, VB/VBH und Legrabox. `cncToSvg` transformiert Maschinenkoordinaten in ViewBox-Koordinaten; gemeinsame Operation-Utilities liefern ID, Maße sowie Auswahlfarben.

## CNC-Compiler

Der Compiler des Korpuskonfigurators leitet Operationen aus Bauteilrolle, Position, Verbinder- und Sektionskonfiguration ab. Wichtige Stufen:

- `ensureCnc` normalisiert die CNC-Struktur jedes Teils.
- `resolveSectionBoundaries` ordnet Sektionsgrenzen realen Bauteilen zu.
- `compileShelf`, `compileLegrabox` und `compileSpax` erzeugen fachbezogene Operationen.
- `compileSectionFunctions` verarbeitet Funktionen im Sektionsbaum.
- `compileCnc` koordiniert Rückwand, Beschläge, Verbinder und Sektionsoperationen.

Die Compilerfunktionen verändern beziehungsweise ergänzen die Teileliste. Aufrufer sollten Eingaben deshalb nicht als unveränderlich behandeln.

## Projektzeiterfassung

`TimeTracking` lädt Projektzeiten und Firmeneinstellungen. `TimeControls` startet, stoppt oder erzeugt Dauerbuchungen und lädt für berechtigte Rollen Benutzeroptionen. `TimeHistory`/`TimeRow` formatieren die Historie, `DurationInput` kapselt die Eingabe einer Dauer.

