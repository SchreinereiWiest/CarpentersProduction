# Carpenters Integration API

Die Dienstschnittstelle unter `/api/service/v1` stellt Verbindungstest, Capability-Discovery und delegierten Laufabbruch bereit. Vertragsstand 1.2 umfasst Aufgaben, CRM, Projekte, Kalender, Dokumente, Zeit, Personal, Kalkulation, Einkauf und Lager. Der [OpenAPI-Vertrag](integration-api.openapi.json) enthält die Methoden, strikten JSON-Schemas, Datenklassen und Scopes. Dienste im Maschinenmodus können weiterhin ausschließlich die technischen Verbindungsoperationen verwenden.

Für Online-Kopplungen und den lizenzunabhängigen Membership-Resolver der Design Suite gilt der [private Kopplungs- und Membership-Vertrag](pairing.md). Die Browser-Administration und bereits eingerichtete Tokens behalten ihren Übergangspfad bis zur geprüften Umschaltung.

## Einordnung des Kundenauftrags

| Schritt | Führender Arbeitsbereich | Übergabepunkt |
| --- | --- | --- |
| Erstgespräch und Datenschutzerklärung | Büro / CRM | Überprüfter Entwurf für Name, Postadresse, Telefon und E-Mail. Kunde nach Freigabe anlegen. |
| Leeres Projekt und Aufmaßtermin | Projekte / Kalender | Eindeutige Kunden-ID übernehmen. Projekt- und Terminentwurf für die Freigabe vorbereiten. |
| Entwurf in Design Suite, PaletteCAD oder lokalem Bildmodell | Design Suite / PaletteCAD | Freigegebene Referenzen in das Carpenters-Projekt übernehmen. Visualisierungen und maßhaltige Zeichnungen klar kennzeichnen. |
| Bilder, Renderings, Anlagen und Cabinet-Konfiguration | AV / Projekte / Dateien | Projektbezogener Import mit Herkunft, Version und Fachprüfung. Schlusskontrolle, Abnahme und Freigabe durch den Chef. |
| Vorläufiges Angebot und zweiter Kundentermin | Aufmaß / Kalkulation / Büro | Mengen und Preise aus den Carpenters-Fachdaten. Maßdaten, Ausführung und Muster beim zweiten Termin abgleichen. |
| Finalplanung, verbindliches Angebot und Fertigungsstart | Büro / AV / Praxis | Freigabe durch den Chef und bestätigte Kundenannahme prüfen. Erst dann an Praxis übergeben. |
| Abschluss, Nachkalkulation und Rechnung | Praxis / Management / Büro | Nachkalkulation und Ablage auf Basis der tatsächlichen Auftragsdaten. Rechnung gemäß bestehendem Freigabeprozess. |

Hermes läuft hinter dem Tool-Gateway des Harness. Die Grenze für Modellrouting, Tool-Registrierung, Abbruch und lokale Verarbeitung liegt auch im Harness. Die Signatur-, Schema- und Versionsangaben auf dieser Seite sind der CP-seitige Vertrag für dessen künftigen Connector. [Harness M5](https://github.com/SchreinereiWiest/AI-Harness/issues/7), [M3](https://github.com/SchreinereiWiest/AI-Harness/issues/5), [Tool-Grenze](https://github.com/SchreinereiWiest/AI-Harness/issues/12).

## Bestands- und Adaptermatrix

Der Stand vor der Implementierung war `9080910`. #171 und #250–#253 waren auf GitHub geschlossen, #198, #118, #247, #249, #187 und #190 offen. Geschlossener Issue-Status belegt keine Betriebsabnahme. Die nachstehende Matrix beschreibt die Fachgrenzen der aktiven und der noch ausstehenden Adapter.

| Bereich | Bestehende Basis und Lizenz | Geplante Projektion / Übergang |
| --- | --- | --- |
| CRM und Kommunikation | `/api/customers`, `/api/contact-history`, Kontaktvalidatoren und Dublettenprüfung, `crm`. Die AV-Kundensuche verwendet `work-preparation` mit eigener Feldgrenze. Vollständiges CRM erfordert Admin oder Manager. | Basis-ID und Name, getrennt von Adresse, Kontaktdaten und Kommunikation. Angabe freigegebener Felder und Kundenbezug vor Suche und Zählung. Anlegen oder korrigieren als eigenständiger geprüfter Entwurf. #263 |
| Projekte, AV und Praxis | `/api/projects`, Projektservice und `projectAccessWhere`, Preflight und `/api/praxis`, `work-preparation`. Status und Eigentümer des Projekts prüfen. | Titel, Status, Fristen, Revision und minimale Hinweise. Metadaten zu Stückliste und Nesting, aktueller Preflight und begrenzte Einkaufszusammenfassung. Projekt- und Terminänderung als Entwurf. Fertigungsfreigabe im bestehenden menschlichen Fachworkflow. #264 |
| Kalender und Aufgaben | `/api/calendar`, `/api/work-assignments`, WorkAssignmentAccess, Sichtbarkeit/Eigentümer, Teilnehmer und Büroaufgaben. | Fälligkeit, Status, erlaubte Personen und Projektbezug. Eigene, Firmen- und Produktionssicht getrennt. Privatdetails geschützt. Neuanlage, Zuweisung und Abschluss getrennt. #262 / #264 |
| Dokumente, Kommunikation und OCR | `/api/files`, `/api/paperless`, `/api/measurement-ocr`. Bestehende Objektprüfung für Dateien und verknüpfte Belege sowie jeweilige Lizenz `crm`, `work-preparation`, `shop` oder `business-management`. | Metadaten, Inhalt und OCR getrennt. Autorisierte Referenz, MIME-, Größen- und Seitenlimits vor Zugriff. Kunden- und Projektzuordnung nur mit fachlicher Prüfung. Keine freien Dateipfade oder Remote-URLs. #265 |
| Zeit und Personal | `/api/time`, Employee-Time-Service, Work Account und Revisionen. Team-/HR-Daten zusätzlich über Managementrechte und `business-management`. | Eigene Zeiten, Tagesrevision und Urlaub. Teamübersicht und Vergütung separat. Gesundheitsbezogene Gründe und Notizen bleiben gesperrt. Korrektur, Prüfung und Export sind getrennte Aktionen. #266 |
| Finanzen, Kalkulation und Angebote | `/api/management`, Berechnungs- und Commercial-Services, `business-management`, `calculation` und `crm`. Management verlangt Admin oder Manager. | Aggregierte Kennzahl mit Zeitraum und Quelle, Details separat. Vorläufige Angebotsentwürfe mit Fachberechnung und Versionsbezug. Zahlung, Rechnungsfreigabe und verbindliche Angebotsabgabe bleiben menschliche Fachentscheidungen. #267 |
| Shop, Lager und Einkauf | `/api/shop`, `/api/materials`, Firefox-Assistent, Preis- und Bestandssichten. `shop` und abhängig vom Lagerpfad `work-preparation`. | Artikel- und Lieferantenreferenzen, Preisstand, vertrauliche Konditionen separat. Bestehende Fachservices für feldweise Änderung und Einkaufsentwurf. Beschaffung und Bestandskorrektur benötigen eigene Freigaben. #268 |

Die vorhandenen Routen verarbeiten Browser-Sitzungen. Die aktiven Adapter verwenden vorhandene Fachdienste, Lizenzprüfungen, Kalender- und Aufgabenzugriffe, Kontaktvalidatoren sowie Preflight-Regeln. Neue Adapter legen erlaubte Eingabefelder, Filter, SQL-Projektion, Ausgabe-DTO, Herkunft, Datenklasse und Ressourcenregeln fest. Filter gelten vor Sortierung, Suche, Zählung, Aggregation oder Relation. Inkompatible Änderungen erhalten eine neue API-Version.

## Zugänge und effektive Rechte

Die Administration unter `/api/settings/integrations` verwendet die Carpenters-Adminsitzung mit Mandantenbindung, Origin- und CSRF-Prüfung sowie dem Lizenzmerkmal `service-api`. In der Entwicklung enthält der Development-Provider dieses Merkmal. Eine produktive Lizenz braucht das explizite Merkmal im Zertifikat oder in der vertrauenswürdigen Lizenzantwort. Die bekannte Browser-Lizenzanzeige und der ausgehende KI-Schlüssel verwenden weiterhin ihre vorhandenen Abläufe.

- Unter **Sicherheit & API-Zugänge** einen Dienst mit Zweck und Modus anlegen. Dienstrechte einzeln wählen und den Account gezielt aktivieren. Neue Dienste sind inaktiv.
- Ein oder mehrere Tokens mit individuellen Teilmengen, 1 bis 90 Tagen Laufzeit und 1 bis 120 Requests pro Minute erstellen. Das Token einmalig kopieren und im Secret-Store des Connectors hinterlegen. Profile sind Auswahlhilfen für einzelne Rechte. Reservierte Fachrechte sind erst nach Veröffentlichung des jeweiligen Adapters zuweisbar.
- Entzogene Dienstrechte werden aus den Tokens entfernt. Bei Rotation gilt die gewählte Überlappung von 0 bis 15 Minuten, maximal bis zum bisherigen Ablauf. Widerruf, Ablauf und Dienstsperre wirken serverseitig für neue Aufrufe. Die Prüfung verwendet keinen Authentifizierungscache.
- Die Zugangsdaten tragen eine technische Mandanten-Routing-ID und Token-ID. Daraus beginnt ein RLS-gebundener Lookup. Autorität entsteht erst nach Vergleich mit dem gespeicherten SHA-256-Prüfwert und erneuter Prüfung von Dienst, Token, Mandant und Lizenz. Der Maschinenmodus verwendet eine eigene Dienstidentität.
- Für effektive Rechte läuft derselbe Evaluator wie beim Dienstaufruf. Für delegierte Konten eine verifizierte Benutzerbindung auswählen. Felder, Betriebsmodus, Rechte, Status, Lizenz und Datenpolicy bestimmen die erlaubten Operationen. Die öffentliche Fehlerantwort enthält keinen Hinweis auf fremde Objekte.

| Administration | Pfade relativ zu `/api/settings/integrations` |
| --- | --- |
| Profil- und Policy-Katalog | `GET /configuration` |
| Aktive Mitglieder | `GET /memberships?after=…` |
| Dienst verwalten | `GET/POST /accounts`, `GET/PATCH /accounts/{accountId}` |
| Token verwalten | `GET/POST /accounts/{accountId}/tokens`, `PATCH …/tokens/{tokenId}`, `POST …/tokens/{tokenId}/rotate`, `POST …/tokens/{tokenId}/revoke` |
| Rechte prüfen | `GET …/tokens/{tokenId}/effective?bindingId=…` |
| Bindungen verwalten | `GET/POST …/bindings`, `POST …/bindings/{bindingId}/revoke` |
| Entwürfe entscheiden | `GET /approvals`, `GET /approvals/{id}`, `POST /approvals/{id}/decision` |
| Zugriff prüfen | `GET /audit` mit optionalem `serviceId`, `actorId`, `operation`, `result`, `from`, `to`, `runId` und `after`. Zeitfilter in UTC. |

Seitennavigation verwendet `nextCursor`. Änderungen verwenden die aktuelle `version` des jeweiligen Dienstes oder Tokens. Werden ein Token erzeugt oder rotiert, erhält die autorisierte Adminsitzung einmalig das Feld `secret`. Wird die Antwort verloren, kann der Admin das betreffende Token identifizieren, widerrufen und neu ausstellen. Verwaltungsantworten sind mit `Cache-Control: no-store` versehen.

## Verifizierte Delegation

Der Betreiber registriert pro delegiertem Dienst einen Aussteller und dessen öffentlichen Ed25519-Schlüssel im SPKI-PEM-Format. Die Key-ID ist der SHA-256-Prüfwert des öffentlichen DER-SPKI. Ein Admin prüft den stabilen Subject-Bezeichner beim Aussteller und wählt eine aktive Mitgliedschaft des Mandanten. Der Authentifizierungskontext verwendet beim Aufruf deren aktuellen Benutzer und Rolle.

Der Harness sendet das Token im Bearer-Header und eine pro Aufruf signierte kompakte JWS in `X-CP-Delegation`. Der Header lautet `{"alg":"EdDSA","typ":"cp-delegation+jwt","kid":"<Key-ID>"}`. Er enthält genau diese drei Felder. Die Nutzlast enthält genau die folgenden Felder. Für diesen Stand ist `policyVersion` gleich `3`. Vorher ausgestellte Delegationsnachweise müssen mit der aktuellen Version neu signiert werden.

| Claim | Wert |
| --- | --- |
| `iss`, `aud`, `sub` | Registrierter Aussteller, Ziel-Audience und gebundenes Subject |
| `tenant`, `service`, `token` | UUIDs aus der Provisionierung des konkreten Zugangs |
| `run`, `step` | UUIDs des Harness-Laufs und Aufrufs |
| `operation` | Exakte OpenAPI-`operationId` |
| `bodyHash` | SHA-256 als Kleinschreibung in Hex über die tatsächlich übertragenen Bytes. Für GET wird die leere Bytefolge gehasht, für POST z. B. die beiden Bytes `{}`. |
| `serviceGrantVersion`, `tokenGrantVersion`, `policyVersion` | Aktuelle, ganzzahlige Versionen aus der Provisionierung bzw. dem Versionsvertrag |
| `iat`, `nbf`, `exp` | UTC-Unixsekunden mit `iat ≤ nbf ≤ jetzt < exp` und maximal 60 Sekunden Laufzeit |
| `jti` | Mindestens 128 Bit CSPRNG-Zufall, base64url ohne Padding, 22 bis 64 Zeichen |

Die Prüfung ist an genau einen Dienst, Zugang, Lauf, Schritt, Body und eine Operation gebunden. Die Nonce wird in PostgreSQL atomar verbraucht. Auf einem Wiederholungsversuch muss ein neuer signierter Aufruf mit neuer Nonce geplant werden. Ein Widerruf der Benutzerbindung oder ein Schlüsselwechsel ändert die Dienstrechteversion. Der Connector muss die Provisionierungsmetadaten danach aktualisieren. Private Schlüssel verbleiben beim vertrauenswürdigen Gateway.

Für eine zusätzliche CP-seitige Laufsperre signiert der Gateway einen Aufruf von `integration.run.cancel` mit der zu sperrenden Run-ID und gleichem Subject. Der Lauf wird über alle Tokens derselben Bindung für 90 Tage gesperrt. Run-IDs dürfen im Harness nicht wiederverwendet werden. Der Harness beendet die weitere Tool-Ausführung bei Abbruch selbst. Die Laufzeit-Sperre dient zusätzlich zur Absicherung bereits ausgestellter Nachweise.

## Lesen und fachliche Rechte

| Bereich | Kennungen und Grenzen |
| --- | --- |
| Aufgaben | `tasks.list`, `tasks.search`, `tasks.today`, `tasks.read` und `tasks.read.team`. Die persönliche Liste verwendet eigene Teilnahme und eigene Erstellung. Das Teamwerkzeug zeigt ausschließlich nicht-private Aufgaben, für die der delegierte Benutzer im bestehenden Modell Zugriff hat. Bürodaten erfordern die Bürolizenz und entsprechende Rolle. Projekte eines Auftrags bleiben an dessen Objektzugriff gebunden. |
| Tagesbriefing | `integration.daily_briefing` erzeugt einen Berliner Tageszeitraum mit Erzeugungszeit und Quellen-IDs. Aufgaben, Kalenderbereiche und Projekte erscheinen abhängig von `tasks.today`, `calendar.read.*` und `projects.list`. Bei Sommerzeitwechseln ergeben sich 23 oder 25 Stunden. |
| Kontakte | `customers.list.basic`, `customers.search.basic`, `customers.read.basic` und `customers.read.personal`. Suche über Kunden-ID per Detailabfrage, Kundennummer und Namensfelder. Basisfelder lassen Kontaktkanäle und Adressen aus. Personenbezogene Details und paginierte Adressen erfordern das eigene Recht. Bei mehreren Treffern im Harness rückfragen und die richtige stabile ID bestätigen. |
| Gespräche | `crm.communications.list` liefert gezielte Metadaten in einem Zeitfenster bis 90 Tage. `crm.communications.read` liefert begrenzte Gesprächs- und Telefonnotizen; Rohmails, Anlagen und externe Kommunikationsdaten bleiben gesonderten Adaptern vorbehalten. |
| Projekte | `projects.list`, `projects.search`, `projects.read` und optional `projects.read.procurement`. Die Details enthalten Stammdatenrevision, Status, Fristen, lizenzierte Planungsdaten, Stücklisten-/Nesting-Metadaten und den vorhandenen Prüfstatus. Aufgaben erfordern ein separates Recht. Die Einkaufsübersicht zeigt nur Verfügbarkeit und Mengenstatus eines begrenzten, autorisierten Einkaufsdokuments. |
| Kalender | `calendar.read.own`, `calendar.read.company` und `calendar.read.production` trennen eigene Termine, Firmenkalender und Produktionsplanung. Abruf in einem Zeitfenster bis 31 Tage. Fremde private Termine erscheinen als begrenzte Frei-/Belegt-Intervalle ohne IDs, Titel oder Beteiligte. Diese Intervalle haben eine eigene Begrenzungsanzeige. Projektvorhaben respektieren den Projektzugriff. |

Fachliche Leseoperationen verwenden POST mit striktem JSON-Body. Die signierte Delegation bindet genau diese Bytes. Listen liefern standardmäßig 15, höchstens 25 Datensätze je Seite. Ein Cursor gilt nur im gleichen Zugriffs- und Filterkontext. Die OpenAPI-Operation-ID ist der CP-Werkzeugname für den registrierten Harness-Adapter.

## Freigabepflichtige Mutationen

Alle fachlichen Schreiboperationen in dieser Ausbaustufe verwenden das CP-Freigabeverfahren. Reine technische Operationen wie der Verbindungstest und der Laufabbruch haben einen eigenen Vertrag. Der Harness verwendet eine delegierte Identität mit den entsprechenden `integration.mutation.*`-Scopes und den jeweils separat freigegebenen Fachscopes.

| Risiko | Operationen |
| --- | --- |
| Lesen | Fachoperationen aus der obigen Übersicht |
| Freigabe mit Feldvergleich | Datei und Dokumentzuordnung, Zeit- und Urlaubsvorgänge, Personal-Jahresprofil, vorläufiges Angebot und interne Einkaufslisten. Aufgabe erstellen, zuweisen, Details ändern, abschließen und wieder öffnen. Kunde mit optionalem Vornamen anlegen, Kontaktfelder und Anschriften gezielt ändern. Gesprächs- oder Telefonnotiz speichern. Leeres Projekt anlegen und zulässige Stammdaten oder frühe Standardphase bearbeiten. Eigene Termine und freigegebene Projekttermine planen bzw. verschieben. |
| Menschlicher Fachworkflow | Newsletter-Einwilligung, Abwesenheitsänderung, Projektaktivierung, Fertigungsfreigabe, Abschluss, verbindliche Angebote, Zahlungs- und Rechnungsfreigaben, externe Bestellungen, Lagerkorrektur, Exporte und Löschung. |

1. `integration.mutation.prepare` mit `operation`, `args` und einer zufälligen UUID als `idempotencyKey` aufrufen. Ressourcenänderungen verlangen die bekannte `expectedVersion` aus CP. Aufgaben verwenden die ganzzahlige Workflow-Version, andere Ressourcen den Zeitstempel. Adressänderungen berücksichtigen zusätzlich die Adressrevision. Die Antwort liefert eine Entwurfs-ID und einen Fingerprint.
2. Unter **Einstellungen → Sicherheit & API-Zugänge → Aktionsfreigaben** prüft ein Admin den exakten Feldvergleich und die Datensatzreferenzen. Bestätigung oder Ablehnung erfolgt mit der autorisierten Browser-Sitzung und CSRF. Der Dienstzugang kann diese Entscheidung nicht treffen. Der private Vorschlag wird verschlüsselt gespeichert und bei Abschluss entfernt.
3. `integration.mutation.execute` mit der Entwurfs-ID und dem Fingerprint signieren. Dienst, Token, Mandant, Mitglied, Bindung und Run müssen zum Entwurf passen. Der neue Ausführungsschritt erhält eine eigene Step-ID. Der Server prüft Berechtigung, Freigabe, Zeitlimit, Version und Feldvergleich erneut. Der Datensatz und die Ausführungsquittung werden in derselben PostgreSQL-Transaktion geschrieben.
4. Bei Timeout oder Verbindungsabbruch `integration.mutation.status` mit einer neuen Delegations-Nonce aufrufen. Zur Wiederauffindung eines Entwurfs ohne bekannte ID das Tupel `operation` und `idempotencyKey` angeben. Ein unklarer Dispatch bleibt beim Harness bis zur Statusabfrage im Zustand `unknown`. Ein paralleler oder wiederholter Ausführungsversuch liefert bei bereits erfolgter Übernahme dieselbe Quittung. Andere Argumente unter demselben Schlüssel erzeugen einen Konflikt.
5. `integration.mutation.cancel` beendet ausstehende Schritte. `integration.run.cancel` sperrt zusätzlich den gesamten Lauf für die betreffende Benutzerbindung. Bereits übernommene Datensätze werden über die Quittung nachvollzogen. Fachliche Rücknahmen laufen über den jeweiligen CP-Workflow.

Entwürfe sind 20 Minuten gültig. Quittungen und Schlüssel für Wiederholungsschutz bleiben sieben Tage verfügbar. Der verschlüsselte Feldvergleich wird bei einer terminalen Entscheidung sofort und bei Ablauf spätestens beim nächsten Retention-Lauf entfernt. Die API schreibt Entwürfe und Auditdaten mit dem vorhandenen Verschlüsselungsschlüssel aus `TENANT_SECRET_ENCRYPTION_KEY`. Die Auditansicht hält technische Referenzen und Entscheidungen für 90 Tage vor.

### Synthetischer Kundenauftrag

Für einen fiktiven Kunden mit bestätigter Datenschutzerklärung kann der Harness zuerst `customers.search.basic` zur eindeutigen Zuordnung verwenden. Ist ein Neukunde gewünscht, ist dies eine Beispielnutzlast für `/api/service/v1/mutations/prepare`. Der Gateway signiert die tatsächlichen UTF-8-Bytes und sendet seinen Bearer separat.

```json
{
  "operation": "customers.create",
  "idempotencyKey": "85752f55-21b9-4008-9816-1456115c02b7",
  "args": {
    "lastName": "Muster",
    "phoneLandline": "+49 30 5550100",
    "email": "kontakt@example.test",
    "address": {
      "street": "Testweg",
      "houseNumber": "1",
      "postalCode": "12345",
      "city": "Musterstadt"
    }
  }
}
```

Der Harness wartet auf die bestätigte Übernahme und nutzt die zurückgegebene Kunden-ID für `projects.create`. Separat bestätigte Schritte können `crm.communications.create`, `tasks.create` und `calendar.create.production` mit einem Aufmaßtermin ausführen. Für Produktionstermine muss der delegierte Benutzer Admin sein. Produktions-, Montage- und Urlaubsveränderungen bleiben in ihren jeweiligen Fachabläufen. Der Harness meldet pro Schritt Status und Resultatlink. Projekte werden zunächst inaktiv angelegt.

## Synthetischer Verbindungstest

Nach lokaler Aktivierung, Einrichtung eines Maschinenkontos und Vergabe der gewünschten technischen Scopes `CP_SERVICE_TOKEN` sicher in der Testumgebung bereitstellen. `cp.example.test` ist ein Platzhalter für die interne TLS-Testadresse.

```sh
printf 'header = "Authorization: Bearer %s"\n' "$CP_SERVICE_TOKEN" |
  curl --config - --fail-with-body https://cp.example.test/api/service/v1/capabilities

printf 'header = "Authorization: Bearer %s"\n' "$CP_SERVICE_TOKEN" |
  curl --config - --fail-with-body -H 'Content-Type: application/json' --data '{}' \
    https://cp.example.test/api/service/v1/connection/verify
```

Der zweite Aufruf speichert den verifizierten Testzeitpunkt für genau dieses Token. Discovery liefert relative Pfade und ausschließlich im aktuellen Modus wirksame Operationen. Das Protokoll begrenzt eingehendes JSON auf 4 KiB und Ergebnisse auf 128 KiB. Der gesonderte Binärupload nimmt höchstens 5 MiB zuzüglich 37 Byte Referenz an. Der Dienst arbeitet mit begrenzter Parallelität und setzt fünf Sekunden Deadline und lässt keine Query-Parameter zu. Pro Backend laufen höchstens 32 Anfragen gleichzeitig. Das pro Token konfigurierte minutengenaue Limit gilt gemeinsam über Backend-Instanzen. Der interne Gateway begrenzt zusätzlich Verbindungen und fehlgeschlagene Anmeldungen am Eingang.

## Vertiefte Fachadapter

### Dokumente und Kommunikation

`documents.read.metadata` verwendet eine CP-Dokument-ID mit Quelle oder einen Suchbegriff, Projekt-, Kunden- oder Artikelbezug in einem Zeitfenster von höchstens 90 Tagen. Gemischte Suchen liefern getrennte Quellen und Cursor. Der Adapter prüft Bereich, Rolle, Lizenz und Verknüpfung in der Datenbank. Die Text-/Binärvorschau erfordert `documents.read.content` und ist auf 64 KiB beschränkt. Größere Dateien werden über ihre bestehende CP-Ansicht bearbeitet. `documents.read.ocr` liest begrenzte Paperless-Textauszüge und vorhandene Aufmaß-OCR-Ergebnisse. `crm.communications.read.email` und `crm.communications.read.phone` gelten separat. Inhalte und externe Metadaten tragen `untrusted: true`.

Der Gateway reserviert mit `documents.artifacts.reserve` eine zufällige UUID, Dateiname, MIME-Typ, Größe und SHA-256. Er sendet an `/documents/artifacts/upload` die UUID in UTF-8, ein LF-Byte und den unveränderten Dateiinhalt als `application/octet-stream`. Der Delegations-Hash bindet den gesamten Body. Die API vergleicht Länge, Prüfsumme, Dateiendung und Dateisignatur. Uploads verwenden einen privaten, kurzlebigen Bereich in Garage. Vertrauenswürdige Dateiquellen und eine gegebenenfalls nötige Malwareprüfung sind Teil der Betriebsfreigabe. Die Dateiprüfung ersetzt keinen Malware-Scanner.

`documents.artifacts.status` liefert den Zustand nach einem unterbrochenen Upload. Identische Bytes können erneut an dieselbe reservierte UUID gesendet werden. Die Übernahme als Kunden- oder Projektdatei bzw. Shop-Anhang folgt separat über `documents.create` bzw. `shop.attachments.create`. CP erzeugt die Datei-ID und die autorisierte Zuordnung atomar mit der Quittung. Das Binärobjekt wird beim bestätigten Import innerhalb von Garage weiterverwendet. Eine nicht übernommene Reservierung ist 45 Minuten gültig und wird über die Storage-Löschwarteschlange bereinigt. `documents.update` verknüpft bestehende Paperless-Belege per bestätigtem Versionsvergleich. Postfach- und Paperless-Zugangsdaten verbleiben in CP.

### Arbeitszeit und Personal

`time.read.own` liefert für bis zu 31 Berliner Kalendertage Arbeitsintervalle, Pausen, Projektzeit, Soll/Ist, Revision, Zeitkonto und zulässige Urlaubs-/Ausgleichsdaten. Die Projektzeit zeigt Original- und effektive Minuten getrennt. `time.read.team` gibt für berechtigte Leitungsrollen nur eine reduzierte Tagesübersicht einer aktiven Mitgliedschaft zurück. Teamabfragen, Personalprofil und Gehalt haben unterschiedliche Scopes. Gesundheitskategorien, Abwesenheitsnotizen und PDF-Exporte sind im Integrationsvertrag gesperrt.

Eigene Timer und Korrekturen laufen über `time.write.own`, Projektbuchungen über `time.projects.write.own`, Projektzeitsnap über `time.read.snap` und `time.snap.write.own`. Die vorhandenen CP-Zeitdienste behandeln Überschneidungen, Revisionen, bestätigte Arbeitstage und den Übergang in das Zeitkonto. `time.days.write.own` kann einen eigenen Tag nach Prüfung bestätigen oder mit Begründung erneuern. Urlaub und Zeitausgleich werden per Antrag erfasst. Eine Leitungsentscheidung erfordert `time.approve` und eine separate menschliche Freigabe durch eine andere Person als den Antragsteller. Private Jahresprofile und Vergütung sind einzeln freischaltbar. Gehaltsänderungen erfordern zusätzlich das ausdrücklich zugewiesene Vergütungsrecht.

### Management und Entwürfe

`finance.read.summary` liefert eine CP-Office-Liquiditätsvorschau und offene Posten mit EUR, Zeitraum, Erzeugungszeit und ausgewiesener Abdeckung. Ein Zusammenfassungsprofil ohne Vergütungsrecht beschränkt sich auf beleggebundene Planung. Mit zusätzlichem Recht kann es die vollständige Office-Vorschau abrufen. `finance.read.detail` gewährt separat paginierte Rechnungsmetadaten und begrenzte Jahresziele. Kostenstellensätze verlangen `finance.read.rates` und zusätzlich Vergütungsrecht. Freigegebene Projektnachkalkulationen zeigen über `calculation.read` Soll-/Ist-Stunden, Materialkosten sowie ausgewählte Kostenstellenstunden auf Grundlage der CP-Snapshots. Personalrohdaten bleiben aus diesen Antworten heraus.

Ein Angebotsentwurf verweist auf ein freigegebenes Projekt oder eine Kommission des Kunden. `calculation.read.source` liefert dafür die benötigte Revision. `calculation.create` und `calculation.update` laden die berechneten CP-Positionen, zeigen den Betrag und die Quellenstände im Freigabediff und schreiben ein bestehendes `CommercialDocument` im Status `draft`. CP berechnet die Beträge mit der vorhandenen Angebotslogik. Fehlende Kalkulationsstände führen zu einem Konflikt. Angebotsabgabe und Rechnungen bleiben eigene CP-Fachaktionen.

### Einkauf und Lager

`shop.search`, `shop.read` und `shop.suppliers.read` geben begrenzte Stamm- und Lieferantendaten zurück. `shop.read.prices` trennt Nettopreis, Einheit, Währung, Preisquelle, Aktualität und verfügbare DATANORM-Alternative. Fehlende Staffel- und Lieferzeitdaten bleiben als solche erkennbar. Manuelle Artikelanlage und Einzeländerungen verwenden die vorhandene Shop-Assistenten-Validierung und SKU-Dublettenprüfung. Preisänderungen brauchen Preisrecht und Freigabe. Herstellerdateien verwenden den geprüften Upload und die bestehende Anhangstruktur.

`inventory.read` verwendet die vorhandenen Lagerstammdaten und Artikelverknüpfungen. Für Reservierungen liefert das aktuelle Modell keinen verlässlichen Wert. `purchasing.read` liefert Einkaufslisten und gespeicherten Projektbedarf. Vergleichbare Mengen können bei passenden Artikel-, Lieferanten- und Einheitendaten als Fehlmenge erscheinen. `purchasing.draft` und `purchasing.update` übernehmen genehmigte interne Einkaufslisten mit optionalem Projektbezug. Projektlisten erscheinen in der bestehenden Einkaufsansicht mit Projektlink. Lieferantenabrufe laufen weiterhin in den vorhandenen CP-Shop- und Firefox-Workflows.

## Betrieb und Datenschutz

- `SERVICE_API_ENABLED` ist standardmäßig aus. `SERVICE_API_AUDIENCE` ist die feste Zielbindung für die Installation. Vor Aktivierung eine installationsspezifische Audience setzen und die Lizenz sowie Testzugänge provisionieren. Die DB-Migration vor dem Backend-Start anwenden.
- Den Dienstpfad über eine dedizierte interne HTTPS-Route bereitstellen. DNS über den Kubernetes-Service und Freigabe über Namespace- und Pod-Labels für den Gateway. Den Pfad am öffentlichen Browser-Ingress sperren. Bei TLS-Terminierung am internen Proxy `SERVICE_API_TRUST_TLS_PROXY=true` erst setzen, wenn der Proxy die Weiterleitungsheader selbst ersetzt und das Backend nur über vertrauenswürdige Ingress-Pfade erreichbar ist. CA und Zertifikatsprüfung im Gateway konfigurieren. Die Backend-Verbindung zusätzlich absichern, wenn sie ein anderes Vertrauenssegment berührt.
- Die Datenklassen sind `PUBLIC`, `INTERNAL`, `PERSONAL`, `CONFIDENTIAL`, `RESTRICTED` und `SECRET`. Die technischen und fachlichen Antworten tragen die vom jeweiligen Adapter bestimmte Klasse mit `LOCAL_ONLY` und Herkunft. Neue Geschäftsadapter müssen lokale Verarbeitung und konservative Weitervererbung der höchsten Schutzklasse für Exporte, Aggregationen, Folgeaufträge und Artefakte einhalten. Unbekannte Herkunft, Geheimnisse und Gesundheitsangaben sind derzeit gesperrt. Freitext aus Dokumenten oder Shop-Daten ist eine Datenquelle ohne Tool-Autorität.
- Das Audit speichert nur technische Referenzen und Entscheidungen. Registrierte Dienstzugriffe, Ausführungsablehnungen und Adminänderungen werden mandantengebunden protokolliert. Unbekannte oder nicht verifizierbare Zugangsdaten erzeugen keine mandantengebundenen Einträge. Wiederholte Überschreitungen desselben Tokenlimits werden innerhalb des Fensters zusammengefasst. Die Ansicht zeigt die letzten 90 Tage. Das Backend entfernt abgelaufene Audit-, Nonce- und Laufsperreinträge beim Start und täglich. Proxy-, APM- und Request-Logs müssen Bearer, Delegationsheader und Adminantworten redigieren.
- Portable Carpenters-Backups enthalten Geschäftsobjekte. Integrationsidentitäten, Tokenprüfwerte, Bindungen, Laufsperren, Entwürfe, temporäre Uploads und Integrationsaudit bleiben außerhalb des portablen Formats. Eine vollständige Wiederherstellung im gleichen Mandanten erhält die Integrationsverwaltung und bricht ausstehende oder bereits freigegebene Entwürfe gegen den vorherigen Datenstand ab. Bei einer neuen Installation Zugänge erneut provisionieren. Native PostgreSQL-Backups enthalten den Integrationsteil und gehören in geschützte, verschlüsselte Sicherungen. Nach Restore aus einem älteren Stand die API deaktiviert halten, widerrufene Grants und Schlüssel erneut abgleichen und Tokens rotieren, bevor ein Zugang freigegeben wird.
- Im Fehlerfall die Schnittstelle über `SERVICE_API_ENABLED=false` und/oder am internen Gateway sperren. Einzelne Dienste und Tokens sind gezielt widerrufbar. Nach deaktivierter Route lässt sich die vorausgehende Backend-Version mit den additiven Tabellen betreiben.
- Produktivfreigabe setzt Shop- und Betriebsabnahme sowie die Harness-Gesamtabnahme #269 voraus. Bis dahin mit einem separaten Testmandanten und synthetischen Daten arbeiten. Für die Schlusskontrolle bleiben in CP die zuständigen Menschen verantwortlich.

## Lokal prüfen

```sh
node --test test/integration-api.test.js
```

Für den HTTP-/RLS-Test eine isolierte lokale PostgreSQL-Datenbank namens `integration_api_test` mit allen Migrationen vorbereiten. `INTEGRATION_API_TEST_DATABASE_URL` auf genau diese Testdatenbank setzen. Der Test erzeugt zwei getrennte Benutzerbindungen, mehrere Mandanten, befristete Zugangsdaten und synthetische Lizenzen. Testdatenbank und Schlüssel sind als Wegwerfressourcen vorgesehen.

Die Freigabegates, Secret-Referenzen und die Abnahmematrix stehen im [Betriebsbuch für die Integrations-API](integration-operations.md).
