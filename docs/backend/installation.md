# Installation & Konfiguration

## Voraussetzungen

- Node.js 22 (entspricht dem Backend-Dockerfile)
- pnpm
- PostgreSQL
- ein S3-kompatibler Garage-Endpunkt

## Backend lokal installieren

```bash
cd Backend
pnpm install
pnpm exec prisma generate
pnpm run dev
```

`pnpm run dev` startet `tsx watch src/server.js`; `pnpm start` startet `node src/server.js`. Beide Varianten lauschen auf Port `5000`.

Der automatische CRM-Kontaktverlauf benötigt zusätzlich Valkey und den
separaten Worker `pnpm run worker:contact-history`. Docker Compose startet
diesen Dienst als `contact-history-worker` automatisch. IMAP-Zugangsdaten
werden nicht als Umgebungsvariablen konfiguriert, sondern ausschließlich über
die Firmeneinstellungen verschlüsselt gespeichert.

## Umgebungsvariablen

Die Werte werden über `Backend/.env` geladen. Die Datei wird aus `Backend/.env.example` erzeugt, ist ignoriert und darf keine echten Zugangsdaten im Repository enthalten.

```bash
cp Backend/.env.example Backend/.env
```

| Variable | Verwendung |
|---|---|
| `NODE_ENV` | `production` erzwingt HTTPS und setzt Cookies mit `Secure`; lokal üblicherweise `development` |
| `DATABASE_URL` | PostgreSQL-Verbindung für Prisma |
| `JWT_ACCESS_SECRET` | Signieren und Prüfen des Login-Cookies |
| `JWT_REFRESH_SECRET` | Nur von `generateRefreshToken` verwendet; kein Refresh-Endpunkt registriert |
| `LICENSE_PROVIDER` | Lizenzquelle: `development`, `database` oder `remote` |
| `LICENSE_CACHE_TTL_MS` | Dauer des mandantenbezogenen Lizenzcaches in Millisekunden |
| `LICENSE_PUBLIC_KEY` | öffentlicher RS256-Schlüssel für den `database`-Provider |
| `LICENSE_SERVER_URL` | Basis-URL von MoebelDesignLicencing für den `remote`-Provider; in Produktion HTTPS |
| `LICENSE_SERVER_API_KEY` | geheimes Bearer-Token für die Backend-zu-Backend-Verbindung |
| `LICENSE_SERVER_PRODUCT_ID` | Produktkennung im Lizenzserver, standardmäßig `carpenters-production` |
| `LICENSE_SERVER_TIMEOUT_MS` | Timeout eines Lizenzserver-Aufrufs, 250 bis 60000 ms |
| `ALLOWED_ORIGINS` | kommaseparierte Browser-Origins inklusive Schema für CORS und CSRF-Origin-Prüfung |
| `S3_ENDPOINT` | interner Garage-Endpunkt für Upload und Delete |
| `S3_PUBLIC_ENDPOINT` | für den Browser erreichbarer Endpunkt signierter Download-URLs |
| `S3_ACCESS_KEY` | S3 Access Key |
| `S3_SECRET_KEY` | S3 Secret Key |
| `S3_BUCKET` | Bucket für Dateien, Einstellungen, Wochen- und Projektdaten |
| `BOOTSTRAP_ADMIN_*` | optionale Zugangsdaten für das einmalige Admin-Skript |
| `BOOTSTRAP_USER_*` | optionale Zugangsdaten für das einmalige Benutzer-Skript |

Beispiel ohne echte Geheimnisse:

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
NODE_ENV=development
JWT_ACCESS_SECRET=CHANGE_ME
JWT_REFRESH_SECRET=CHANGE_ME
LICENSE_PROVIDER=development
LICENSE_CACHE_TTL_MS=300000
ALLOWED_ORIGINS=http://localhost:5173,https://app.example.test
S3_ENDPOINT=http://garage:3900
S3_PUBLIC_ENDPOINT=https://storage.example.test
S3_ACCESS_KEY=CHANGE_ME
S3_SECRET_KEY=CHANGE_ME
S3_BUCKET=carpenters-storage
```

Der vollständige Remote-Vertrag und die spätere Umschaltung stehen unter [Lizenzierung](licensing.md).

## Prisma

Nach einer Änderung am Schema:

```bash
cd Backend
pnpm exec prisma generate
pnpm exec prisma migrate dev --name BESCHREIBUNG
```

Für eine bestehende Produktionsmigration ist statt `migrate dev` der kontrollierte Befehl `pnpm exec prisma migrate deploy` vorgesehen.

Nach Änderungen am Prisma-Schema werden Backend und Kontaktverlauf-Worker in der Entwicklungsumgebung neu gebaut. Beide Container laden den zum Schema passenden Prisma-Client aus ihrem Image.

```bash
docker compose up -d --build --no-deps carpenters-backend contact-history-worker
```

## CORS

Die erlaubten Origins werden kommasepariert über `ALLOWED_ORIGINS` konfiguriert. Jeder Wert muss vollständig mit Schema und gegebenenfalls Port angegeben werden, beispielsweise `https://example.test`. Dieselbe Liste schützt CORS und mutierende Requests vor fremden Origins.
