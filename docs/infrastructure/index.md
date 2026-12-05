# Infrastruktur

## Docker Compose

Der Compose-Verbund enthält die Anwendungsdienste und ihre Infrastruktur.

| Dienst | Aufgabe | Interner Port |
|---|---|---:|
| `carpenters-frontend` | React/Vite-Anwendung | 5173 |
| `carpenters-backend` | Express-API | 5000 |
| `documentation` | statisch gebautes MkDocs über Nginx | 80 |
| `carpenters-postgres` | PostgreSQL 16 | 5432 |
| `garage` | S3-kompatibler Objektspeicher | 3900 |
| `carpenters-valkey` | Job-Warteschlange | 6379 |
| `contact-history-worker` | Hintergrundverarbeitung der Kontakthistorie | |
| `measurement-ocr` | Hintergrundverarbeitung für OCR | |

Alle Dienste verwenden `carpenters-network`. Frontend, Backend, Dokumentation und Garage sind zusätzlich an `traefik-proxy` angeschlossen.

## Dokumentation

`Dockerfile.docs` baut die Markdown-Dateien in einer Python-Builder-Stufe mit `mkdocs build --strict`. Das fertige `site/` wird anschließend von einem kleinen Nginx-Container ausgeliefert. Traefik veröffentlicht diesen Dienst unter `http://docs.localhost/`.

```bash
docker compose up -d --build documentation
```

Der Container benötigt keinen direkt veröffentlichten Port. Änderungen an Markdown oder `mkdocs.yml` erfordern einen erneuten Image-Build.

## Garage

Das Backend verwendet path-style S3-Zugriffe und die feste SDK-Region `garage`. Uploads und Löschungen laufen über `S3_ENDPOINT`; signierte Browser-Downloads über `S3_PUBLIC_ENDPOINT`.

Die echte `infra/garage/config/garage.toml` enthält `rpc_secret` und `admin_token` und wird deshalb nicht versioniert. Für eine neue Entwicklungsumgebung wird sie aus der sicheren Vorlage erzeugt:

```bash
cp infra/garage/config/garage.toml.example infra/garage/config/garage.toml
```

Anschließend müssen die `CHANGE_ME`-Werte ersetzt werden. Für `rpc_secret` ist ein 64-stelliger Hexwert erforderlich, beispielsweise aus `openssl rand -hex 32`.

Persistente Garage-Daten liegen laut Compose unter `infra/garage/meta` und `infra/garage/data`. Sie gehören zusammen mit der Garage-Konfiguration in das Backup-Konzept.

## Traefik

Der zentrale Proxy läuft mit `~/Dokumente/Development/compose.yaml` und erstellt beim Start das Netzwerk `traefik-proxy`. Er veröffentlicht den HTTP-EntryPoint `web` auf Port 80. Die Hostregeln stehen als Labels bei den gerouteten Diensten in `compose.yaml`. Unter `av.localhost` priorisiert Traefik `/api` vor dem allgemeinen Frontend-Router.

## Kubernetes

Im Repository sind derzeit keine Kubernetes-Manifeste vorhanden. Für eine spätere Migration werden mindestens Deployments für Frontend und Backend, ein PostgreSQL-Konzept, Garage/PersistentVolumes, Services, Ingress, Secrets, ConfigMaps sowie Readiness-/Liveness-Probes benötigt.
