import { useEffect, useState } from "react";
import axios from "axios";

const endpoint = "/api/settings/integrations";

export const fieldClass = "w-full min-w-0 rounded-lg border border-gray-600 bg-gray-950 px-3 py-2 text-sm text-white";
export const cardClass = "space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4";
export const primary = "ui-button ui-button--primary";
export const dateLabel = date => date ? new Date(date).toLocaleString("de-DE") : "–";

export async function integrationRequest(path, { method = "GET", data, params, signal } = {}) {
  const response = await axios({
    url: `${endpoint}${path}`, method, data, params, signal, withCredentials: true,
    skipOfflineCache: true
  });
  return response.data;
}

export function errorLabel(error) {
  const code = error.response?.data?.error;
  if (code === "PAIRING_STATE_CONFLICT") return "Prüfe den aktuellen Status, die Verbindungsprüfung und die gewählten Scopes.";
  if (code === "MANAGED_BY_PAIRING") return "Dieses Token wird über seine Online-Kopplung verwaltet.";
  if (code === "LICENSE_REQUIRED") return "Die Lizenz enthält keinen API-Zugang für AI-Harness.";
  if (code === "RATE_LIMITED") return "Das Kopplungslimit ist erreicht. Versuche es später erneut.";
  if (code === "VERSION_CONFLICT") return "Die Daten wurden inzwischen geändert. Lade die Seite neu und prüfe die Änderungen.";
  if (code === "APPROVAL_STALE") return "Der Entwurf ist abgelaufen oder seine Freigabegrundlage hat sich geändert.";
  if (code === "FINGERPRINT_MISMATCH") return "Die angezeigte Fassung stimmt nicht mit dem aktuellen Entwurf überein.";
  if (code === "INVALID_INPUT") return "Prüfe die Eingaben und Berechtigungen.";
  if (code === "LICENSE_FEATURE_MISSING") return "Die Lizenz enthält keinen API-Zugang.";
  if (error.response?.status === 404) return "Der Eintrag ist nicht mehr verfügbar.";
  return "Die Anfrage konnte nicht abgeschlossen werden.";
}

export function useIntegrationData(path, revision, query = "") {
  const [state, setState] = useState(null);
  const [page, setPage] = useState(null);
  const key = `${path}:${revision}:${query}`;

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const params = new URLSearchParams(query);
    const cursor = page?.key === key ? page.cursor : null;
    if (cursor) params.set("after", cursor);
    integrationRequest(path, { signal: controller.signal, params }).then(data => {
      if (controller.signal.aborted) return;
      setState(previous => ({
        key, data: cursor && previous?.key === key ? { ...data, items: [...previous.data.items, ...data.items] } : data
      }));
    }).catch(error => {
      if (!controller.signal.aborted) setState(previous => ({
        key, data: cursor && previous?.key === key ? previous.data : null, error: errorLabel(error)
      }));
    });
    return () => controller.abort();
  }, [path, key, page, query]);

  const current = state?.key === key ? state : null;
  const next = current?.data?.nextCursor;
  return { ...current, loading: Boolean(path && (!current || (page?.key === key && next === page.cursor && !current.error))),
    more: next ? () => setPage({ key, cursor: next }) : null };
}

