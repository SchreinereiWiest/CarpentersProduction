# Büro

**Management → Büro** steht Admins und Managern mit der Lizenzfunktion `business-management` zur Verfügung. Freigegebene Ausgangsrechnungen benötigen zusätzlich `crm`.

## Belege und Aufgaben

- **Belege & Aufgaben → Eingangsbelege** zeigt Paperless-Dokumente im Eingang und sichtbare Belegaufträge nach ihrem tatsächlichen Auftragsstatus. Mit **Zuweisen** oder **Auftrag öffnen** öffnet sich der bestehende Auftragsdialog. Belegstatus, Aufgabenstatus und Planung werden einzeln angezeigt.
- **Büroaufträge → + Büroauftrag** erstellt einen normalen Auftrag mit Bürozuordnung. Der Auftrag erscheint auch in der Auftragsübersicht des Bearbeiters. Private Aufträge bleiben beim Ersteller.
- **Als Ausgabe planen** öffnet die Planung mit den verfügbaren Angaben aus Paperless. Für den Paperless-Eingang liegen keine strukturierten Rechnungsbeträge oder Fälligkeiten vor. Diese Felder bleiben zur Prüfung und Eingabe leer.
- **Vorhandene Ausgabe verknüpfen** sucht unter offenen, unverknüpften Ausgaben. Die Zuordnung erfolgt nach Bestätigung. Das System zeigt bei bereits zugeordneten Belegen **Planung öffnen**.
- **Als Einnahme planen** steht für versendete und angenommene EUR-Rechnungen sowie Abschlagsrechnungen zur Verfügung. Sobald zugehörige Abschlagsrechnungen vorliegen, muss für die Schlussrechnung der effektiv zahlbare Bruttorest bestätigt werden. Änderungen, Stornos und fehlende Quellen setzen den noch offenen Prognosebetrag bis zur Prüfung aus.

## Liquidität

1. **+ Einnahme** oder **+ Ausgabe** erfasst einen geplanten Betrag mit Fälligkeit. Ein abweichender erwarteter Zahlungstag verschiebt den Zahlungsfluss in der Vorschau. Die ursprüngliche Fälligkeit bleibt sichtbar.
2. **Ist-Zahlung erfassen** verlangt Betrag, Zahlungstag und eine ausdrückliche Bestätigung. Eine Teilzahlung reduziert den offenen Rest. **Buchhalterisch verbucht** bleibt ohne externen Nachweis unbekannt.
3. Über **Erfasster Ist-Stand** lässt sich ein manueller Tagesendbestand mit Datum und Quelle erfassen. Der Ist-Stand berücksichtigt bestätigte Bewegungen nach diesem Stichtag. Die Prognose addiert und subtrahiert die noch offenen erwarteten Zahlungsflüsse. Ohne Startbestand bleiben Ist-Stand und prognostizierter Endbestand leer. Vergangene offene Termine bleiben als überfällig sichtbar.
4. Über **+ Wiederholung** entstehen Monats-, Quartals- oder Jahrestermine. Einzelne Termine lassen sich verschieben, korrigieren oder aussetzen. Das Serienende begrenzt die noch nicht materialisierten Termine. Bereits bearbeitete Termine bleiben einzeln steuerbar.
5. Mit hinterlegtem Bearbeiter erzeugt **Wiederholungen → Aufträge für die nächsten 30 Tage erzeugen** höchstens einen Fälligkeitsauftrag pro offenem Termin. Einzelne Planungen können über ihren Detaildialog einen Fälligkeitsauftrag erhalten.

Planbeträge, Zahlungen und Startbestand werden centgenau geführt. Beträge in der Prognose beziehen sich auf reale Zahlbeträge. Die Jahreskosten- und Stundensatzkalkulation läuft separat.

## API und Migration

| Methode | Pfad unter `/api/management/office` | Funktion |
| --- | --- | --- |
| GET | `/overview`, `/receipts`, `/tasks`, `/invoices` | Kennzahlen und Arbeitslisten |
| GET | `/source/:type/:id` | Belegdaten, bestehende Planung und Vorschläge für die Verknüpfung |
| GET, POST | `/plans` | Prognose und gefilterte Zahlungsliste laden oder Planung anlegen |
| GET, PATCH | `/plans/:id` | Planung laden, bearbeiten oder stornieren |
| GET | `/plans/:id/history` | Auditverlauf |
| POST | `/plans/:id/document`, `/plans/:id/payments`, `/plans/:id/reminder` | Beleg zuordnen, Ist-Zahlung bestätigen oder Auftrag erzeugen |
| GET, POST | `/series` | Wiederholungen anzeigen und erfassen |
| PATCH, POST | `/series/:id`, `/series/:id/reminders` | Serienende ändern oder Fälligkeitsaufträge erzeugen |
| PUT | `/opening-balance` | Manuellen Tagesendbestand bestätigen |

Die Migration `20261212120000_office_management` ergänzt `ManagementTransaction`, `ManagementPayment` und `WorkAssignment` und führt einen mandantenbezogenen Startbestand ein. Historische Transaktionen behalten ihre bisherigen Werte. In die Büroprognose fließen Einträge mit Bürozuordnung und manuell bestätigte Zahlungen ein.

Die Tests `test/management/office-cash.test.js` und `test/management/office-api.test.js` decken Rechenregeln und den Integrationsablauf ab. Der API-Test nutzt eine eigens migrierte lokale Datenbank namens `office_test` über `OFFICE_TEST_DATABASE_URL`.
