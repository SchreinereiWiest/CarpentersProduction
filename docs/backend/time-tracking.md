# Zeiterfassung

`TimeEntry.duration` wird in Minuten gespeichert. `workType` ist ein freier String; die fachlich erlaubten Werte werden über die Company-Einstellungen gepflegt. `customWorkType` wird getrimmt und bei leerem Inhalt zu `null`.

## Arbeitszeit und Tagesabschluss

Die Mitarbeiterseite verwendet `/api/time/work`. Arbeitsintervalle und tatsächliche Pausen werden als Zeitpunkte mit Zeitzone gespeichert. Die Aufteilung auf Kalendertage erfolgt in `Europe/Berlin`. Geplante Pausen fließen in die Sollzeit ein. Nur erfasste Pausen vermindern tatsächliche Arbeit. Offene und zugeordnete Projektzeiten bleiben in `time_entries`. Historische Projektzeiten sowie gespeicherte Wochen enthalten für sich allein keinen bestätigten Arbeitszeitnachweis.

| Methode und Pfad unter `/api/time/work` | Vertrag |
| --- | --- |
| `GET /days?from=YYYY-MM-DD&to=YYYY-MM-DD` | Einschließender Zeitraum bis 366 Tage. Liefert je Tag Ist-Intervalle, Pausen, Soll, Abwesenheiten, Projektzeiten, Prüfhilfen und Revisionsstand. |
| `POST /intervals`, `PATCH/DELETE /intervals/:id` | `kind: work\|break`. Manuell zwei Angaben aus `startTime`, `endTime`, `duration` senden. Zeitpunkte als ISO-8601 mit Offset oder UTC. Änderungen geben die gelesene `version` an. |
| `POST /intervals/start`, `POST /intervals/:id/stop` | Serverzeit für den separaten Arbeits- oder Pausentimer. |
| `POST /absences`, `PATCH/DELETE /absences/:id` | Ganztags mit einschließenden Datumsgrenzen `from`/`to` oder stundenweise mit `startTime`/`endTime`. Krankheitsbuchungen haben kein Notizfeld. |
| `POST /absences/:id/review` | Die Leitung bestätigt oder lehnt einen Abwesenheitsantrag ab. Bestätigter Urlaub erscheint auch im Kalender. |
| `POST /schedule` | Die Leitung speichert eine Regelwoche ab `effectiveFrom`, optional mit ausschließendem `effectiveTo`. Ohne persönlichen Plan gilt der Unternehmensplan. |
| `POST /days/:date/book-work` | Übernimmt die angezeigten Projektintervalle ausdrücklich als tatsächliche Arbeitszeit. Die Vorschau weist Pausen und ungeklärte Lücken aus. Nur ausgewählte, als Arbeit bestätigte Lücken werden mitgebucht. Die Quelle `project-review` und die Buchungsgrundlage bleiben im Audit nachvollziehbar. |
| `POST /days/:date/confirm`, `POST /days/:date/reopen` | Tagesabschluss und Rücknahme mit der gelesenen `revision`. Hinweise werden vor dem Abschluss geprüft. Bestätigte Tagesstände und Korrekturgründe bleiben in der Historie. |
| `GET /account?from=…&to=…`, `POST /account`, `POST /account/:id/review` | Zeitsaldo und Bewegungen, Kontokorrektur, Übertrag oder Antragsfreigabe. Bestätigte Tagesrevisionen liefern die abgeleiteten Bewegungen. Freizeitausgleich, Urlaubsgutschrift und Ist-Arbeitszeit werden getrennt geführt. |
| `GET/POST /days/:date/snap` | Viertelstunden-Vorschlag, Übernahme, Verwerfen oder Rücknahme. Die Vorschau markiert alle offenen Lücken. Ein Snap kann zusammenhängende oder mehrere getrennte, durch bestätigte Arbeitszeit gedeckte Lücken gemeinsam schließen. Bei der Übernahme validiert der Server den Quellstand erneut. Original-Projektzeit bleibt erhalten. |

Die APIs verwenden standardmäßig den angemeldeten Mitarbeiter. Manager und Admins können `userId` im selben Unternehmen wählen. Schreiboperationen akzeptieren einen UUID-Header `Idempotency-Key`. Wiederholungen mit identischem Schlüssel und Inhalt liefern das Ergebnis der ersten erfolgreichen Ausführung. Änderungen an bestätigten Tagen verlangen eine Begründung und öffnen den Tagesabschluss erneut. In den Unternehmenseinstellungen lässt sich der Tagesabschluss ab dem nächsten Kalendertag der Leitung vorbehalten.

### Arbeitszeitnachweis im Management

`GET /api/management/time-reports?userId=…&from=…&to=…` liefert die Vorschau. Der zugehörige Pfad `/time-reports/pdf` liefert ein A4-PDF. Mit `revision` aus der Vorschau meldet der PDF-Abruf bei geändertem Datenstand HTTP 409. Der Nachweis gruppiert ausgewählte Tage nach ISO-Kalenderwochen und führt Ist-Zeit, Pausen, Soll, Abwesenheiten und Zeitkonto getrennt. Auch unvollständige Monate sind exportierbar und werden entsprechend gekennzeichnet.

### Bestandsdaten, Aufbewahrung und Wiederherstellung

Die Migration legt zusätzliche Tabellen an und kopiert keine Projektzeiten in Arbeitsintervalle. Die Mitarbeiteransicht **Woche → Gespeicherte Kalenderwochen** hält bisherige S3-Wochendateien zugänglich. Gespeicherte Blöcke behalten ihre ursprünglichen Grenzen beim Lesen. Historische Sollpläne aus der Zeit vor Einführung der Planversionen lassen sich nur aus vorhandenen Unternehmensdaten oder explizit dokumentierten persönlichen Planversionen bewerten.

Datenbank- und Vollbackups enthalten Arbeitsintervalle, Sollpläne, Abwesenheiten, Tagesrevisionen, Zeitkontobuchungen und Snap-Zuordnungen. Die Wiederherstellung ergänzt fehlende Arbeitszeitdatensätze im Ursprungsmandanten und behält dort vorhandene Datensätze. Bei alten Archiven ohne diese Tabellen bleiben zwischenzeitlich entstandene Arbeitszeitdaten erhalten. Eine Wiederherstellung benötigt die ursprünglichen Mitarbeiter-Mitgliedschaften. S3-Wochendateien gehören zum vollständigen Backup einschließlich Objektspeicher. PostgreSQL-Backups sollten zusätzlich für eine Wiederherstellung auf einen definierten Datenstand vorgesehen werden.

Die Aufbewahrungsfrist ist in den Unternehmenseinstellungen ab zwei Jahren konfigurierbar. Es gibt keinen automatischen Löschlauf. Die betrieblichen Aufbewahrungs- und Zugriffsregeln sind vor produktiver Nutzung zu prüfen. [Arbeitszeitgesetz §§ 3–5 und 16](https://www.gesetze-im-internet.de/arbzg/BJNR117100994.html) · [BAG 1 ABR 22/21](https://www.bundesarbeitsgericht.de/entscheidung/1-abr-22-21/) · [BMAS zur Arbeitszeiterfassung](https://www.bmas.de/DE/Arbeit/Arbeitsrecht/Arbeitnehmerrechte/Regelungen-zur-Arbeitszeit/Fragen-und-Antworten/faq-arbeitszeiterfassung.html)

## Projektbezogene Timer-Routen

### Timer starten

`POST /api/projects/time/:id/start` ruft `startTime` auf. `:id` ist die Projekt-ID; der Body enthält `userId`, `workType` und optional `customWorkType`. `startedAt` wird auf den Serverzeitpunkt gesetzt. Erfolg: `201` mit dem Datensatz.

### Timer stoppen

`PATCH /api/projects/time/:id/stop` ruft `stopTime` auf; hier bezeichnet `:id` die **TimeEntry-ID**. Die Dauer wird als abgerundete Differenz zwischen `Date.now()` und `startedAt` in Minuten berechnet. Bei einem Berechnungsfehler wird eine Minute gesetzt. `endedAt` und `duration` werden gespeichert.

Die Antwort enthält den aktualisierten Eintrag mit Status `200`.

### Projektzeiten laden

`GET /api/projects/time/:id` lädt alle Einträge des Projekts, absteigend nach `createdAt`, und liefert direkt ein Array. Der Abruf prüft den Projektzugriff. Gültige Snap-Zuordnungen liefern effektive Projektwerte mit einem separaten Feld `original`.

### Dauer ohne Zeitfenster anlegen

`POST /api/projects/time/:id/new` ruft `manualTime` auf. Body: `userId`, `workType`, optional `customWorkType`, `duration`. `startedAt` und `endedAt` bleiben `null`. Diese Einträge erscheinen später unter `/api/time/open` und können Zeitfenstern zugeordnet werden.

## Allgemeine Zeit-Routen

### Tagesansicht

`GET /api/time/day/:date` erwartet `date` als `YYYY-MM-DD`. `getDayEntrys` erzeugt Start und Ende mit dem lokalen Zeitzonenverhalten des Node-Prozesses und lädt alle Einträge mit `startedAt >= Tagesstart` und `< nächster Tagesstart`, aufsteigend sortiert.

Normale Benutzer erhalten eigene Projektbuchungen. Manager und Admins können die Projektbuchungen des Unternehmens für den Tag sehen.

### Offene Zuordnung

`GET /api/time/open` sucht Einträge des angemeldeten Benutzers mit `startedAt: null`. Enthalten ist eine reduzierte Projektrelation `{id,title}`; Sortierung erfolgt absteigend nach `createdAt`.

### Vollständigen Eintrag anlegen

`POST /api/time/new/:id` verwendet `:id` als Projekt-ID. Erwarteter Body:

```json
{
  "userId": "UUID",
  "workType": "Montage",
  "customWorkType": null,
  "startTime": "2026-10-10T08:00:00.000Z",
  "endTime": "2026-10-10T09:30:00.000Z",
  "duration": 90
}
```

`newTime` validiert Zeitpunkte und Dauer gegen die gemeinsame Zeitberechnung. Erfolg: `201`.

### Dauer zuordnen oder splitten

`PATCH /api/time/:id/assign` ordnet einen offenen Dauer-Eintrag einem oder mehreren lückenunabhängigen Zeitsegmenten zu. Zulässig sind Eigentümer, Manager und Admins im selben Mandanten.

Bevorzugter Body:

```json
{
  "segments": [
    {
      "startTime": "2026-10-10T08:00:00.000Z",
      "endTime": "2026-10-10T08:30:00.000Z",
      "duration": 30
    },
    {
      "startTime": "2026-10-10T10:00:00.000Z",
      "endTime": "2026-10-10T10:30:00.000Z",
      "duration": 30
    }
  ]
}
```

Alternativ werden `startTime` und `endTime` als einzelnes Segment akzeptiert; dessen Dauer stammt dann aus dem vorhandenen Eintrag. Jedes Segment muss eine positive ganzzahlige Minutendauer besitzen, exakt seiner Zeitdifferenz entsprechen, und die Summe muss exakt der ursprünglichen Dauer entsprechen. Das erste Segment aktualisiert den vorhandenen Datensatz; weitere werden in einer Prisma-Transaktion erzeugt.

Antwort: `{ "entries": [...], "split": true|false }`. Fehler: `404` unbekannt, `403` fremder Eintrag, `409` bereits zugeordnet, `400` ungültige Segmente.

### Eintrag bearbeiten

`PATCH /api/time/:id` erwartet `projectId`, `workType`, optional `customWorkType`, `startTime`, `endTime` und `duration`. Gültige Zeitpunkte müssen aufsteigend sein. Eine angegebene Dauer muss der Zeitdifferenz entsprechen. Eigentümer, Manager und Admins dürfen ändern.

## Wochen-JSON

`POST /api/time/uploadWeek/:id/:date` serialisiert den gesamten Body als `weekData-{date}.json` und speichert ihn unter einem mandantengebundenen Schlüssel. `:id` ist die Benutzer-ID. Ein vorhandener Datensatz wird überschrieben, andernfalls werden `S3Object` und `File` angelegt.

`GET /api/time/downloadWeek/:id/:date` liefert `{exists:false}` oder eine 900 Sekunden gültige `downloadUrl`. Normale Benutzer dürfen ausschließlich ihre eigene ID verwenden; Admin und Manager dürfen fremde Wochen für Verwaltungszwecke adressieren.

Dieselbe Objektpolicy schützt Zeiteinträge: normale Benutzer dürfen nur eigene Einträge ändern oder zuordnen. Projektbezogene Zeitrouten verlangen zusätzlich Projektzugriff. `GET /api/time/day/:date` filtert für normale Benutzer auf die eigene ID; Admin und Manager sehen alle Einträge des Tages.
