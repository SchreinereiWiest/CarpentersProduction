# Fachmodule

## Nesting

Das React-Modul erzeugt Teile-/Plattenlisten, bewertet 2D-Platzierungen und unterstützt manuelle Streifenpositionierung. Nesting-Daten werden je Projekt als `nesting.json` unter `projects/{projectId}/nesting.json` gespeichert. Details: [Frontend-Projektmodule](../frontend/project-modules.md#nesting).

## CNC

CNC-Einstellungen liegen als `settings/settings-cnc.json` vor. Editor und Compiler laufen im Browser; persistiert wird über die generische Projekt-JSON-API. Details: [CNC-Editor und Compiler](../frontend/project-modules.md#cnc-editor).

## Cabinet Editor

Der Korpuskonfigurator pflegt Sektions-/Frontbäume, erzeugt Teile und kompiliert CNC-Operationen. Projektbezogene Daten werden als `cabinet.json`, Listen als `list.json` gespeichert. Details: [Korpuskonfigurator](../frontend/project-modules.md#korpuskonfigurator).

## CRM

Das CRM stützt sich auf die Prisma-Modelle `Customer`, `CustomerAddress`, `Project`, `Communication` und `Appointment`. Im aktuellen Backend sind HTTP-Routen für Kunden und Projekte vorhanden; eigenständige CRUD-Routen für Kommunikation und Termine fehlen noch.

## Listen

Projektbezogene Listendaten werden als `list.json` gespeichert. Wie bei Nesting und Cabinet liefert der GET-Endpunkt eine signierte URL statt den JSON-Inhalt direkt auszuliefern.

## Lager und Shop

Für Platten und Kanten lassen sich im Lager jeweils Lieferant und Lieferantenartikelnummer hinterlegen. Die interne Materialnummer bleibt für die Arbeitsvorbereitung erhalten. Verknüpfte Artikel erscheinen im Shop unter **Lagerartikel**, im **Archiv** und in der Auswahl für **Shop-Daten fetchen**.

Beim Anlegen oder Ändern einer Verknüpfung übernimmt das Lager verfügbare Nettopreise aus dem DATANORM-Import. Für Lieferanten mit Firefox-Erweiterung läuft der Abruf über **Shop-Daten fetchen**. Bei einem erneuten Abruf werden die Lagerpreise aktualisiert. Stückpreise für Platten werden über Breite und Höhe in €/m² umgerechnet. Stück- und Rollenpreise für Kanten werden über die hinterlegte Einkaufsmenge in €/m umgerechnet. Fehlt ein Nettopreis oder ist die Einheit unbekannt, bleibt der gespeicherte Lagerpreis erhalten.

Kanten haben eine eigene Materialnummer und einen eigenen Lagerbestand in Rollen. Beim Erstellen einer Platte lässt sich eine passende Kante mit vorbereiteter Materialnummer anlegen und gemeinsam mit der Platte speichern. Vorhandene Kantendaten werden übernommen. Ob Kanten in der Lagerliste erscheinen, lässt sich im Filter einstellen. Die Ansicht wird in IndexedDB auf dem Gerät gespeichert.

Über **Bestellmenge** lassen sich Platten in Stück und Kanten in Rollen direkt für den Einkauf freigeben. Die Positionen erscheinen im Shop unter **Freigegebene Artikel** als **Lagerbedarf**. Der Lagerbestand wird dabei nicht verändert.
