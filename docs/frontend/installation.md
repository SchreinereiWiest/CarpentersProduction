# Installation und Entwicklung

## Voraussetzungen

- Node.js 22
- pnpm
- laufendes Backend unter demselben Origin oder ein passender Vite-Proxy

## Lokaler Start

```bash
cd Frontend
pnpm install
pnpm run dev
```

Vite lauscht wegen `server.host: true` auf allen Interfaces. Dateibeobachtung verwendet Polling, damit Hot Reload auch mit Docker-Bind-Mounts funktioniert.

## Compose

Den zentralen Proxy starten und dann aus dem Repository-Stamm Compose aufrufen.

```bash
docker compose -f ~/Dokumente/Development/compose.yaml up -d
docker compose up -d --build carpenters-frontend carpenters-backend
docker compose logs -f carpenters-frontend
```

Der Frontend-Container stellt Vite intern auf Port `5173` bereit. Traefik veröffentlicht das Frontend unter `http://av.localhost` und leitet `/api` an das Backend weiter. Die Dokumentation ist unter `http://docs.localhost` erreichbar.

## Befehle

| Befehl | Zweck |
|---|---|
| `pnpm run dev` | Vite-Entwicklungsserver mit HMR |
| `pnpm run build` | optimierter Produktionsbuild nach `dist/` |
| `pnpm run preview` | lokalen Vite-Build vorab anzeigen |
| `pnpm run lint` | ESLint über das Frontend ausführen |

## Build und Laufzeit

Das aktuelle Dockerfile führt während des Image-Builds `pnpm run build` aus, startet danach aber den Vite-Entwicklungsserver. Für einen echten Produktionsbetrieb sollte `dist/` von einem statischen Webserver ausgeliefert werden. API-Pfade sind relativ; Frontend und Backend sollten deshalb über denselben öffentlichen Origin erreichbar sein.

## Wichtige Dateien

| Datei | Aufgabe |
|---|---|
| `src/main.jsx` | Provider, Router und Seitenzuordnung |
| `src/index.css` | globale Styles und Tailwind-Einbindung |
| `vite.config.js` | React-/Tailwind-Plugins und Dev-Server |
| `Dockerfile` | Node-/pnpm-Image und Containerstart |
| `package.json` | Abhängigkeiten und Skripte |

