# Private Kopplung und Mitgliedschaft

Carpenters bleibt Anbieter der Dienst-Tokens und setzt die Fach- und Freigabepolicy der [Integrations-API](integration-api.md) durch. Der [Kopplungsvertrag v1](pairing.openapi.json) setzt die Felder und Sicherheitsgrenzen aus der gemeinsamen Harness-Spezifikation um. Die lokale Abnahme verwendet synthetische Clients. Die Harness-Registry, der Vault und die produktive Certificate Authority werden im Harness bereitgestellt. [Harness-Pairing #41](https://github.com/SchreinereiWiest/AI-Harness/issues/41), [Lifecycle #47](https://github.com/SchreinereiWiest/AI-Harness/issues/47).

| Zweck | Pfad | Freigabe |
| --- | --- | --- |
| Provisionierung und Erneuerung | `/api/pairing/v1/pairings/{tenantId}/{pairingId}/{action}` | Vertrauenswürdiges Clientzertifikat, Proof of Possession, bei Änderungen nach der Provisionierung zusätzlich der aktuelle Token |
| Carpenters-Fachdienste | `/api/service/v1` | Carpenters-Lizenzmerkmal `service-api`, explizite Dienst- und Token-Scopes sowie die vorhandene Delegations- und Fachpolicy |
| Design-Suite-Mitgliedschaft | `POST /api/identity/v1/membership` | Eigene Audience, delegationsfreier Maschinenzugang mit ausschließlich `identity.membership.verify`, Clientzertifikat und einmaliger frischer Anfrage |

## Inbetriebnahme

Die additive Prisma-Migration vor dem Backend einspielen. Der private Listener startet mit `SERVICE_PAIRING_ENABLED=true`. `SERVICE_API_ENABLED` und `SERVICE_API_AUDIENCE` steuern die Carpenters-Fachschnittstelle weiterhin. Die Audience ist pro Installation festzulegen. Mitgliedschaftsprüfungen lesen die aktive CP-Mitgliedschaft direkt aus der Datenbank. Die Design Suite prüft ihre Produktlizenz separat.

Dem privaten Listener ein installationsspezifisches Serverzertifikat, dessen Schlüssel und ein Client-CA-Bundle als Dateien übergeben. Die Schlüssel bleiben bei ihrem TLS-Endpunkt. Auf Kubernetes den Listener mit `SERVICE_PRIVATE_HOST=0.0.0.0` binden und nur einen internen ClusterIP-Service auf `SERVICE_PRIVATE_PORT` (Standard 5444) erstellen. DNS und SAN des Serverzertifikats müssen zusammenpassen. Der Client prüft den internen Hostnamen und seine konfigurierte Server-CA. CP prüft die tatsächliche TLS-Clientverbindung mit dem Client-CA-Bundle. TLS terminiert an CP. Proxy- oder Actor-Header verleihen keine Identität.

```yaml
apiVersion: v1
kind: Service
metadata:
  name: carpenters-integrations
  namespace: carpenters
spec:
  selector: {app: carpenters-backend}
  ports:
    - {name: integration-mtls, port: 5444, targetPort: 5444}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: carpenters-integration-ingress
  namespace: carpenters
spec:
  podSelector:
    matchLabels: {app: carpenters-backend}
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: harness}
          podSelector:
            matchLabels: {app: tool-gateway}
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: design-suite}
          podSelector:
            matchLabels: {app: design-suite-backend}
      ports:
        - {protocol: TCP, port: 5444}
    - from:
        - namespaceSelector:
            matchLabels: {kubernetes.io/metadata.name: ingress}
          podSelector:
            matchLabels: {app: ingress-controller}
      ports:
        - {protocol: TCP, port: 5000}
```

Die Labels an die Installation anpassen. NetworkPolicies gelten additiv. Weitere autorisierte Zugriffe auf den vorhandenen Browser-Port bleiben Teil der bisherigen Betriebsregeln. Den privaten Port keinem öffentlichen Ingress zuordnen. Der Browser-Port beantwortet Kopplungs- und Membership-Pfade mit HTTP 404. Alte ungekoppelte CP-Tokens funktionieren während der Migration wie bisher. `SERVICE_API_REQUIRE_PRIVATE=true` sperrt anschließend auch deren Fachroute am Browser-Port. Die erstmalig provisionierten Server-TLS-Dateien und Client-CA sind die statischen Bootstrap-Vertrauensdaten. Änderungen an diesen Dateien lädt der Listener im laufenden Betrieb. Ausstellungen für einzelne Kopplungen erfordern keine Änderung an Ingress oder Pod-Secrets.

## Erstkopplung

Im Harness-Panel eine CP-Integration mit TLS-Clientauthentifizierung und der UUID des CP-Mandanten registrieren. Die dort angezeigte Dienst-ID ist die Instanz-ID für die CP-Einladung. Das CA-Bundle des CP-Servers im Harness für diesen Dienst als `CA_TRUST` hinterlegen. Die CP-Einladung in der Betriebsart „delegated“ erstellen, die bestätigten Scopes in CP wählen und Code, Challenge und Audience an das Harness-Panel übergeben. Nach der CP-Freigabe die Kopplung im Harness fortsetzen. Nach erfolgreicher Verifikation in CP aktivieren und im Harness einen Fachtest ausführen. Die Freigabe der Benutzer-Subjects und Ressourcen bleibt erforderlich.

Der gemeinsame Wire-Test verwendet den echten Harness-Transport, den privaten CP-Listener, temporäre Zertifikate und eine synthetische PostgreSQL-Datenbank. `AI_HARNESS_CHECKOUT` zeigt auf einen benachbarten Harness-Checkout mit installierten Backend-Abhängigkeiten.

```sh
cd Backend
AI_HARNESS_CHECKOUT=/path/to/AI-Harness \
  INTEGRATION_API_TEST_DATABASE_URL=postgresql://localhost/integration_api_test \
  pnpm exec tsx --test test/pairing.test.js
```

`GET /api/pairing/v1/discovery` liefert nach mTLS die Audience, den Zweck und das CP-Profil für die im Zertifikat registrierte Instanz. Der CP-Adapter verwendet das Profil `cp-online-enrollment-v1` mit einem bereits von der externen PKI ausgestellten Client-Leaf. Der Betreiber legt die passenden Server-Vertrauensdaten im Zielsystem fest.

1. Im Zielsystem pro Instanz eine stabile UUID und einen lokalen Client-Schlüssel mit CSR erzeugen. Das autorisierte Ausstellungsverfahren der privaten PKI stellt ein Clientzertifikat mit genau einem URI-SAN aus: `urn:cp-pairing:harness:<uuid>` oder `urn:cp-pairing:design-suite:<uuid>`. Die private PKI muss ausgestellte Client-Identitäten auf den jeweiligen Betreiber begrenzen. CP nimmt weder CA-Schlüssel noch frei konfigurierbare Ziele entgegen. Der Harness erzeugt getrennte Ed25519-Schlüssel für den Kopplungsnachweis und die Benutzerdelegation.
2. Unter **Einstellungen → Sicherheit & API-Zugänge → Online-Kopplungen** Ziel, Instanz, Zweck, Modus und Scopes wählen. Für die Design Suite ist nur Membership zulässig. Carpenters zeigt einmalig einen Code und eine Challenge für 15 Minuten. Der Code ist ein servergenerierter 256-Bit-Wert mit technischer Mandanten- und Kopplungs-ID. In CP liegt nur sein Prüfwert. Das Zielsystem legt den zugelassenen CP-Endpunkt und die Server-CA in seiner Registry fest. Code und Secret bleiben außerhalb von URLs, CLI-Argumenten und Logs.
3. Das Zielsystem sendet `claim` mit Code, Challenge und öffentlichem Schlüssel für den Kopplungsnachweis sowie gegebenenfalls dem öffentlichen Delegationsschlüssel. Der Nachweis verbindet diese Anfrage mit der zuvor autorisierten TLS-Instanz. CP verbraucht den Code atomar und speichert den tatsächlich am TLS-Socket beobachteten SHA-256-Zertifikatsfingerprint. Höchstens acht Codeversuche werden je Kopplung akzeptiert. `status` meldet dem gleichen kryptografisch nachgewiesenen Client den Freigabestand.
4. Der CP-Admin gleicht den Fingerprint mit dem Zielsystem ab und bestätigt ihn. `exchange` stellt dann einmalig einen 30-Tage-Token aus. Der Client speichert den Rohwert unmittelbar in seinem Vault. CP zeigt nach der Ausgabe nur technische IDs, Präfix, Versionen, Zeiten und Status. Falls die Ausgabe vor Aktivierung verloren ging, kann der nachgewiesene Client mit `reissue` die bisherige Ausgabe widerrufen und einmalig Ersatz erhalten. Je Enrollment sind insgesamt höchstens vier Ausgaben erlaubt.
5. Das Zielsystem ruft `verify` mit dem neuen Bearer auf. Der CP-Admin aktiviert anschließend die geprüfte Kopplung. Der Harness nutzt weiter `X-CP-Delegation` mit dem vorhandenen Ed25519-Vertrag und registriert geprüfte Subjects separat. Fachliche Scopes werden zusätzlich zur technischen Verbindung einzeln freigegeben. Ein Agentenentwurf erfordert eigene Rechte. Die menschliche Freigabe, der Projektzugriff und die datenklassenspezifischen Scopes gelten für gekoppelte Zugriffe unverändert.

### Signierter Kopplungsnachweis

Sämtliche Kopplungsoperationen senden `X-CP-Pairing-Proof` als kompakte Ed25519-JWS. Der Header enthält genau `alg: "EdDSA"`, `typ: "cp-pairing+jwt"` und `kid` (SHA-256-Hex des öffentlichen DER-SPKI). Das Payload enthält genau diese Felder.

| Feld | Wert |
| --- | --- |
| `version` | Zeichenfolge `"1"` |
| `tenant`, `pairing`, `instance`, `aud` | Provisionierte IDs und exakte Ziel-Audience |
| `operation` | Der Aktionsname im Pfad, etwa `exchange` |
| `bodyHash`, `fingerprint` | SHA-256-Hex der tatsächlichen übertragenen UTF-8-Bytes und des TLS-Clientzertifikats im DER-Format |
| `iat`, `exp`, `jti` | UTC-Unixsekunden mit `iat ≤ jetzt < exp` für höchstens 45 Sekunden. JTI aus mindestens 128 Bit CSPRNG, Base64url ohne Padding. |

Nur POST mit JSON bis 4 KiB. Jede Rotation und Wiederholung erhält einen frisch signierten Nachweis. Die dauerhaft gespeicherte Nonce verhindert konkurrierende und wiederholte Einlösung. Antworten verwenden `Cache-Control: no-store` und eine technische Request-ID. Die nutzbaren Tokenwerte erscheinen ausschließlich in `exchange`, `reissue` und `rotate`.

### Rotation, Verlust und Migration

- Für Routineerneuerung ein neues Client-Leaf mit identischem URI-SAN über die private PKI beschaffen. `rotate` mit aktuellem Token und Clientzertifikat signieren. Die Aktion bindet das neue Token an den vorgesehenen SHA-256-Fingerprint und hält die laufende Generation aktiv. Das Ziel speichert das Ergebnis im Vault und bestätigt innerhalb von 15 Minuten mit `verify` über das neue Clientzertifikat. Dann werden aktuelle und vorherige Generation atomar gewechselt. Die alte Generation darf höchstens 15 Minuten überlappen und höchstens bis zu ihrem bisherigen Ablauf. Maximal eine vorige Generation bleibt gültig.
- Neue Scopes benötigen eine ausdrückliche CP-Adminfreigabe. Routine-Rotation übernimmt die vorhandene Schnittmenge. Um neu freigegebene Rechte zu erhalten, muss das Ziel sie bei Rotation ausdrücklich in `scopes` anfordern. Entzogene Rechte und die zugehörigen Versionen wirken unmittelbar.
- Nach Verlust der Rotationsantwort mit der bisherigen Generation `status` und gegebenenfalls `recover` aufrufen. `recover` widerruft eine noch nicht aktivierte Ausgabe. Ein nach bestätigter Rotation verlorener Verify-Response lässt sich mit dem neuen Token erneut prüfen. Bei Verlust aller nutzbaren Zugangsdaten meldet der Admin die Kopplung als verloren und richtet sie neu ein. Bereits gesperrte Kopplungen dürfen durch einen Datenbank-Rollback nicht wieder in Betrieb gehen. Nach einer Wiederherstellung vor Freigabe der Route Vault, Versionen und Widerrufe abgleichen.
- Bei Wechsel des Delegationsschlüssels die betreffenden Läufe zuerst im Harness beenden oder auslaufen lassen und `overlapMinutes=0` verwenden. CP lässt den Wechsel bei offenen Freigabeentwürfen nicht zu. Die neue Rechteversion invalidiert alte Nachweise. Subjects und Benutzerbindungen bleiben erhalten.
- Zur CP-Migration in der Kopplung die bestehende Token-ID auswählen. Der alte Token bleibt lesegeschützt in seinem ursprünglichen Ablauf aktiv. Der neue Token bekommt höchstens die Schnittmenge aus bisherigen Token- und Kontorechten sowie den bestätigten Scopes. Delegierte Migration verwendet den registrierten öffentlichen Schlüssel und die bestehenden Bindungen. Nach erfolgreichem fachlichem Test über den privaten Listener **Legacy-Zugänge abschalten** wählen. Der Schritt widerruft alle noch ungekoppelten Tokens des Dienstkontos. Gegenstellen müssen vor diesem Schritt einzeln geprüft sein.

`POST .../revoke` mit leerem JSON-Objekt, aktuellem Bearer und frischem Proof für `operation:"revoke"` widerruft die eigene provisionierte oder aktive Kopplung. Die Antwort enthält `{version:"1",pairingId,status:"revoked",revision}`. Der Vorgang sperrt alle Generationen dieser Kopplung. Bei einem bereits verlorenen Zugang bleibt der Widerruf in der CP-Administration möglich.

## Design-Suite-Resolver

Die Design Suite verwendet eine eigene, genau an die gekoppelte Instanz gebundene Audience. Der Bearer muss zur genau passenden TLS-Clientidentität gehören. Für Mischbetrieb hält die Registry getrennte Credentials, Zertifikate und Ausstellerinformationen. Der Membership-Client sendet bei jeder Anfrage eine neue zufällige Nonce (`X-CP-Request-Nonce`, mindestens 128 Bit, Base64url ohne Padding) und die aktuelle UTC-Unixzeit in Sekunden (`X-CP-Request-Time`). CP verwendet ein 45-Sekunden-Zeitfenster und verbraucht jede Nonce atomar pro Kopplung. Das verifizierte TLS bindet diesen Request einschließlich der JSON-Bytes an die Clientidentität.

```json
{
  "tenantId": "123e4567-e89b-42d3-a456-426614174000",
  "userId": "123e4567-e89b-42d3-a456-426614174001"
}
```

HTTP 200 enthält genau die bestätigten IDs, `role` (`user`, `manager` oder `admin`), `active: true` und `policyVersion: 1`. Ein fremdes, fehlendes, deaktiviertes oder gelöschtes Paar liefert dieselbe Antwort `404 MEMBERSHIP_UNAVAILABLE`. Der Resolver gibt weder Namen noch Kontakt- oder Fachdaten zurück. Membership wird bei jedem Aufruf geprüft. Offlinezustand und Fehler liefern keine Freigabe. Der Client darf die Prüfung weder für fachliche Schreibzugriffe noch für sensible Daten durch lokale Annahmen ersetzen.

In der Suite `SERVICE_IDENTITY_URL` auf die feste interne HTTPS-Adresse unter `/api/identity/v1/membership` setzen. `SERVICE_IDENTITY_TOKEN_FILE` und die Dateien `SERVICE_IDENTITY_TLS_CA_FILE`, `SERVICE_IDENTITY_TLS_CERT_FILE`, `SERVICE_IDENTITY_TLS_KEY_FILE` auf die aus Registry und PKI provisionierten Werte verweisen. Die Suite liest sie pro Aufruf ein und prüft Policyversion und beide IDs. Der Betreiber stellt ein konsistentes aktuelles Dateiset bereit, etwa durch atomaren Versionswechsel der Referenzen. In der Übergangszeit erneuert der Betreiber die Suite-Credentials mit einem protokollfähigen Client. Das Suite-Pairing-UI und die Registry-Integration werden in den Partneraufgaben bereitgestellt.

Auditzeilen enthalten erlaubte technische IDs, Zeitpunkt, Aktion und Ergebnis. Sie enthalten keine angefragte Benutzer-ID im Membership-Audit und keinen Code, Tokenrohwert oder Schlüssel. Das vorhandene Integration-Audit besitzt die übliche Aufbewahrungsfrist. Je Token gelten minutengenaue Limits. Rückgaben für ungültige Zertifikate, Credentials, Replay und ungültige Bodyformen sind im Vertrag beschrieben.
