# Betriebsbuch für die Integrations-API

Dieses Betriebsbuch beschreibt den CP-seitigen Vertrag für den Hermes-Connector. Der Connector läuft im vertrauten Harness-Gateway. Die produktive Betriebsfreigabe erfolgt mit dem Betreiber nach dem Shop- und Betriebsbereitschaftsgate und nach Abnahme des tatsächlich eingesetzten Harness-Stands. [Masterissue #254](https://github.com/SchreinereiWiest/CarpentersProduction/issues/254) · [Abnahme #269](https://github.com/SchreinereiWiest/CarpentersProduction/issues/269) · [Harness M5](https://github.com/SchreinereiWiest/AI-Harness/issues/7).

## Bereitstellung und Provisionierung

1. Vor dem Rollout eine geschützte native PostgreSQL-Sicherung und eine Wiederherstellungsprobe mit synthetischen Daten vorsehen. Produktions- und Testmandant erhalten getrennte Zugänge und Schlüssel. Welche Geschäftsdaten im portablen CP-Format enthalten sind, bestimmt die vorhandene Backup-Policy.
2. Mit der autorisierten Migrationsrolle die Prisma-Migrationen anwenden, danach Backend und Frontend mit deaktivierter Dienstschnittstelle starten. Die Tenant-Policies müssen auf `service_accounts`, `api_tokens`, `external_identity_bindings`, `service_delegation_nonces`, `service_cancelled_runs`, `service_mutations` und `service_artifacts` erzwungen werden. Scoped Aufrufe verwenden dieselbe Laufzeitrolle wie die CP-Fachabfragen.
3. Über eine dedizierte interne HTTPS-Route ausschließlich den Servicepfad für das Harness-Gateway freigeben. Service-DNS, Namespace- und Pod-Labels für NetworkPolicy verwenden. Browser-Ingress und Agent-Sandbox erhalten keinen Zugriff auf den internen Servicepfad. Die Netzregeln erlauben direkte CP-, DB-, Garage-, Paperless-, IMAP- und Lieferantenzugriffe ausschließlich aus den jeweils zuständigen Anwendungsdiensten.
4. Eine vertrauenswürdige CA und den tatsächlichen DNS-Namen des internen Dienstes im Connector konfigurieren. Zertifikatsprüfung und Hostname-Pinning auf den registrierten Zielnamen aktiv halten. TLS am internen Proxy darf in CP nur als Proxy-TLS vertraut werden, wenn der vertrauenswürdige Hop Weiterleitungsheader serverseitig ersetzt und direkte Zugriffe auf dessen Backend-Port ausgeschlossen sind.
5. Mit einer aktiven Carpenters-Admin-Sitzung und dem Lizenzmerkmal `service-api` den gewünschten Dienst anlegen. Das öffentliche Ed25519-SPKI und den stabilen Aussteller des Gateways eintragen. Jeden externen Subject-Bezeichner tatsächlich prüfen und einer aktiven CP-Mitgliedschaft zuordnen. Service-Grants und Token-Grants einzeln vergeben. Roh-Tokens einmalig in den Secret-Store des Gateways übernehmen.

| Seite | Konfiguration |
| --- | --- |
| CP | `SERVICE_API_ENABLED=false`, installationsspezifische `SERVICE_API_AUDIENCE`, `SERVICE_API_TRUST_TLS_PROXY=false` als Ausgangspunkt |
| CP-Lizenz | Explizit `service-api` plus die fachlich benötigten Module wie `crm`, `work-preparation`, `shop`, `calculation` oder `business-management` |
| CP-Geheimnisse | `TENANT_SECRET_ENCRYPTION_KEY` aus dem vorhandenen Secret-Store. Backend-interne DB-, Garage- und Paperless-Referenzen wie im jeweiligen Dienst vorgesehen |
| CP-Speicher | Privater Garage-Bucket, vorhandene Speicher-Löschwarteschlange, begrenzte externe Verbindungen zu zugeordneten Diensten |
| Harness-Connector | Registrierte interne HTTPS-Basis, CA-Vertrauensanker, feste Audience, CP-Mandant, Dienst-ID, Token-ID, Secret-Referenz, öffentlicher Key-Fingerprint, Aussteller und aktuelle Grant-/Policy-Versionen |
| Harness-Signer | Ed25519-Privatschlüssel ausschließlich im Gateway. Delegation mit UTC-Uhr, einmaliger Nonce, Tool-ID, Run-/Step-IDs und SHA-256 des tatsächlichen Bodys signieren |
| Harness-Runtime | Registrierte, versionierte Tooldefinitionen und Egress-Beschränkung. Nur lokale Modellverarbeitung für CP-Daten und daraus abgeleitete Ergebnisse |

Proxy- und APM-Konfigurationen redigieren `Authorization`, `X-CP-Delegation`, Upload-Bodies, Freigabediffs, Rohantworten und Credential-Verwaltung. Die API-Antworten enthalten `X-Request-Id`, Klassifikation und Provenienz. Bei der TLS-Erneuerung die Folgekette vor dem Umschalten im synthetischen Connector testen, CA-Wechsel über eine kontrollierte Vertrauensüberschneidung durchführen und alte Vertrauensanker danach entfernen.

## Gestufte Freigabe und Fehlerbehandlung

| Stufe | Zulässige Prüfung | Ausstiegskriterium |
| --- | --- | --- |
| Betrieb gesperrt | Migration, Backup/Restore, Browserregression, Rechteverwaltung | Fachliche Systeme und Backend starten, Servicepfad meldet deaktiviert |
| Synthetischer Gateway | Verbindung mit separatem Testmandanten, gültiger und abgelehnter TLS-/Actor-Identität, begrenzter Discovery | Interner verifizierter TLS-Aufruf und erwartete Ablehnungen |
| Gezieltes Lesen | Ein getrenntes Konto pro Zweck, erst eigene Zeit/Urlaub und minimales Firmenprofil | CP-Grenzen für Rollen, Scopes, Objektfelder, Pagination und `LOCAL_ONLY` entsprechen der Matrix |
| Einzelne Freigaben | Kunde, Aufgabe, Projekt, Termin sowie isolierte Dokument-/Shop-/Zeit-/Angebotsfälle | Diff, Entscheidung, Übernahme, Ergebnislink und Audit sind je Schritt nachvollziehbar |
| Geschützte Module | Eigene Serviceprofile für Gehalt, Management, Preise und Dokumentinhalte | Negative Privatheits-, Aggregations-, Lizenz- und Tenant-Tests, dokumentierte Betreiberentscheidung |
| Produktiver Einsatz | Freigabe je Scope und registriertem Dienst | Konkreter CP-/Harness-Stand, abgeschlossene Shop-/Betriebsbereitschaft, aktiv überprüfte Netzwerk- und Modellgrenzen |

Ein Service-Token ist ein technischer Zugang. Personelle Autorität entsteht erst aus der aktuellen User-/Membership-Bindung. Klassifizierte Eingaben, OCR, Dokument-, Mail- und Shop-Inhalte liefern Sachinformationen und werden im Harness als untrusted Daten weitergereicht. Erkenntnisse und Folgeaufträge erben die strengste Quellklasse. Tokens und Gateway-Schlüssel gehen weder an Modelle noch an Browser-Tooling.

Für die Rotation ein neues Token mit gezielt ausgewählter Überlappung provisionieren. Den Connector umschalten und mit Authentifizierung testen. Altes Token anschließend widerrufen oder den festgelegten Ablauf prüfen. Delegationen mit alter Token-, Dienst- oder Policy-Version verfallen. Ein Schlüsselwechsel des Connectors ändert die Dienstrechteversion. Ausstehende Freigaben müssen gegen den aktuellen Stand neu vorbereitet werden. Bei einem kompromittierten Dienst zuerst Dienst oder Gateway sperren, danach die Zugangsdaten ersetzen.

Die technische Ursache einer unbekannten Ausführung wird über Quittung, Status und Audit festgestellt. Nach Netzwerkfehlern mit neuer Delegations-Nonce `integration.mutation.status` für die bekannte Entwurfs-ID aufrufen. Bei verlorenem Prepare-Ergebnis die Kombination aus Operations-ID und Idempotency-Key nachschlagen. Nach einem Upload-Timeout zuerst `documents.artifacts.status` abfragen. Fachliche Schritte unabhängig melden, bereits übernommene Resultate in CP prüfen und ausstehende Schritte bei Bedarf über den Run abbrechen. Schritt-, Run-, Request-, Dienst- und Ressourcen-ID ermöglichen die Zuordnung zwischen Gateway und CP. Roh- oder Zugangsdaten gehören nicht in die Diagnose.

Zur Abschaltung den internen Gateway-Pfad schließen, `SERVICE_API_ENABLED=false` setzen und betroffene Tokens oder Dienste gezielt widerrufen. Additive Tabellen für einen API-Rollback stehen lassen. Vor einem nativen Restore die Schnittstelle sperren. Nach dem Restore Schlüssel, Mandanten, Rollen, Grant-Versionen und Widerrufe erneut prüfen und Tokens rotieren, bevor ein Zugang freigegeben wird. Portable Wiederherstellung bricht ausstehende Integrationsentwürfe ab. Native Sicherungen können alte technische Zustände und verschlüsselte Vorschläge enthalten und unterliegen eigener Aufbewahrung. Aktive Entwürfe verfallen nach 20 Minuten, Quittungen nach sieben Tagen, Integrationsevents nach 90 Tagen. Unfertige Uploads laufen nach 45 Minuten ab und werden durch Retention und Löschwarteschlange bereinigt.

## Prüfmatrix für den Connector

| Grenze | Synthetischer Positivfall | Synthetischer Negativfall |
| --- | --- | --- |
| Transport und Maschinenzugang | Explizites Discovery und Verbindungstest pro Token | Deaktivierte Route, Cookie am S2S-Pfad, fehlendes oder widerrufenes Token, fremde Audience, untrusted Proxy, Browser-Adminpfad über Bearer |
| Delegation und Rolle | Zwei CP-Zugehörigkeiten mit demselben Dienst, getrennte Run-/Step-Korrelation | Veränderter Body, abgelaufene oder wiederverwendete Nonce, gesperrte Mitgliedschaft, falscher Run, Token einer anderen Person |
| Tenant, Objekt und Felder | Aktiver Mandant, Zweckrechte, zulässige Projektion stabiler IDs | Fremde Dokument-/Projekt-/Mitarbeiter-ID, Cursor außerhalb der erlaubten Auswahl, zusätzliches Feld, Finance-Summary-Token auf Finance-Detail |
| CRM, Aufgabe, Projekt und Termin | Synthetischer Kundenkontakt mit separat bestätigten Teiloperationen, Freigabebrowser und CP-Ergebnislinks | Private Aufgabe/Termindetails, abgelehnte Freigabe, Stale-Version, unerlaubte Produktion, doppelte Anlage |
| Dokumente und Kommunikation | SHA-256-bestätigter Upload, Zuordnung, Textauszug aus fiktivem Beleg und E-Mail | MIME-Mismatch, Dateiname mit Pfad, falscher Digest, Weiterleitung, fremde Datei, Metadaten-Scope auf Inhalt, unerlaubte URL, untrusted Text als Befehl |
| Zeit und Personal | Eigene Schicht, Pause und Urlaub mit DST-Grenze, getrennte Leitungssicht | Fremdes Konto über Own-Scope, Gesundheitsfeld, eigene Antragsfreigabe, Gehalt über Basis-Token, Rollenentzug |
| Kalkulation und Einkauf | CP-berechneter Angebotsentwurf, freigegebene Artikeldaten und Projektliste | Betragsfeld aus dem Modell, fehlende oder geänderte Kalkulationsquelle, unzulässiger Preis, Dublette, externe Bestellung, Statusfreigabe |
| Datenschutz und Aufbewahrung | Strukturierte Projektion, verschlüsselte Entwürfe, Audit mit Referenzen | Zugangsdaten oder Freitext im Audit, portable Sicherung mit Rohwerten, stale Grants nach Restore |
| Wiederanlauf | Stabile Quittung nach erneutem Start, Übernahme und Audit in einer Transaktion | Blind wiederholte fachliche Aktion, abgebrochener Run, Race, verlorene unbekannte Uploadantwort |

Für den lokalen Smoke-Test genügt ein isolierter Namensraum und eine PostgreSQL-Datenbank `integration_api_test` auf Loopback. Nach Anwendung aller Migrationen im Backend ausführen:

```sh
node --test --test-timeout=40000 test/integration-api.test.js
```

Der DB-/HTTP-Teil wird mit `INTEGRATION_API_TEST_DATABASE_URL` für diese lokale Testdatenbank aktiviert. Die Fixture erzeugt zufällige Zugangsdaten, separate synthetische Mandanten, CP-Sitzungen und signierte Delegationen. Für die zusätzliche HTTPS-Prüfung in der Suite mit `INTEGRATION_API_TEST_TLS_CERT` und `INTEGRATION_API_TEST_TLS_KEY` ein lokales Testzertifikat für `localhost` und dessen Schlüssel bereitstellen. Garage und Paperless werden in den entsprechenden Abnahmeszenarien simuliert.

## Lokale Abnahme

- Die CP-Tests prüfen die OpenAPI gegen die registrierten Operationen, getrennte Mandanten und Serviceprofile, echte CP-Sitzungen, signierte Delegationen, widerrufene Rechte und die TLS-Verbindung mit lokalem Testzertifikat.
- Das synthetische Szenario prüft Dokumentzuordnung nach API-Neustart und wiederholtem Abschlussaufruf, eine zurückgewiesene Paperless-Weiterleitung, Zeit- und Gehaltsrechte, einen von CP berechneten Angebotsentwurf sowie getrennte Artikel- und Preiszugriffe.
- Im lokalen Browser wurde die Übernahme eines Entwurfs bei 1440 × 900 und die Ablehnung bei 390 × 844 geprüft.
- Der vollständige Lauf bestand 191 Backend-Tests mit aktivierten Datenbanksuites und 601 Frontend-Tests. Prisma-Schema und Frontend-Build waren erfolgreich.
- Die Tests verwenden ausschließlich synthetische Daten. Für die operative Abnahme den Ablauf mit dem registrierten Harness-Connector und dem freigegebenen Testmandanten wiederholen. Referenzen dafür sind das [OpenAPI-Schema](integration-api.openapi.json) und die [Fach- und Freigabeverträge](integration-api.md).

## Offene Betriebsabnahme

- Aktuellen Stand und tatsächliche Abnahme von #198 und der betriebsnotwendigen Arbeiten bestätigen.
- Harness M3/M5 gegen den dokumentierten CP-Vertrag anbinden und die tatsächlichen Partner- und Bereitstellungsversionen dokumentieren. Dafür sind Anpassungen im Harness- und Deployment-Repository separat einzuplanen.
- TLS, NetworkPolicy, Bild-/Dokumentprüfung, Secret-Rotation, lokale Modellverarbeitung und Restore unter den tatsächlichen Betriebsbedingungen freigeben.
- Echte Kunden-, Personal-, Lieferanten- und Finanzdaten erst nach fachlicher und betrieblicher Freigabe nutzen. Fachliche und rechtliche Betriebsentscheidung liegen beim Betreiber.
