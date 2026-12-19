import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import axios from "axios";
import { listProjectFiles } from "../../../../shared/cache/project-indexed-db.js";
import { syncProjectForProduction } from "../../../../shared/cache/project-cache.js";
import { preflightErrorMessage, preflightIsCurrent, saveFindingConfirmation } from "../../preflight/preflight-ui.js";

const awaitingSync = ["pending", "error", "conflict", "local"];
const sameDocument = (a, b) => a === null && b === null || Boolean(a?.id && b?.id && a.id === b.id && a.version === b.version);

export function useCabinetPreflight({ projectId, enabled, dirty, saving, documents, reloadCabinet }) {
  const [data, setData] = useState(null);
  const [readError, setReadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(false);
  const request = useRef(0);
  const operation = useRef(false);
  const base = `/api/projects/${projectId}/preflight`;

  const refresh = useCallback(async (signal, foreground = false) => {
    const id = ++request.current;
    if (foreground) setChecking(true);
    try {
      const [{ data: result }, queue] = await Promise.all([
        axios.get(base, { params: { view: "cabinet" }, signal, skipOfflineCache: true }),
        listProjectFiles({ projectId, statuses: awaitingSync })
      ]);
      if (id !== request.current || signal?.aborted) return;
      setData(result);
      setPending(queue.length > 0);
      setReadError("");
    } catch (error) {
      if (id === request.current && !signal?.aborted) setReadError(preflightErrorMessage(error));
    } finally {
      if (id === request.current && !signal?.aborted) setChecking(false);
    }
  }, [base, projectId]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const update = () => {
      if (!operation.current) void refresh(controller.signal);
    };
    const onFiles = event => {
      if (!operation.current && (event.detail.projectId === projectId || event.detail.fileName === "settings-cnc.json")) {
        void refresh(controller.signal, true);
      }
    };
    void refresh(controller.signal, true);
    const timer = window.setInterval(update, 15000);
    window.addEventListener("focus", update);
    window.addEventListener("online", update);
    window.addEventListener("project-file-changed", onFiles);
    window.addEventListener("offline-cache-changed", update);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("online", update);
      window.removeEventListener("project-file-changed", onFiles);
      window.removeEventListener("offline-cache-changed", update);
    };
  }, [documents, enabled, projectId, refresh]);

  const status = data?.status;
  const matchingDocuments = data?.documents && documents &&
    Object.keys(data.documents).every(file => sameDocument(documents[file], data.documents[file]));
  const ready = enabled && !dirty && !saving && !pending && !checking && !readError && matchingDocuments;
  const current = Boolean(ready && preflightIsCurrent(status));
  const latest = useRef({ current, ready, dirty, saving, enabled });
  useLayoutEffect(() => {
    latest.current = { current, ready, dirty, saving, enabled };
  }, [current, ready, dirty, saving, enabled]);

  const act = async (action, message) => {
    if (operation.current) return null;
    operation.current = true;
    ++request.current;
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const result = await action();
      setNotice(message);
      return result;
    } catch (error) {
      setActionError(preflightErrorMessage(error));
      if (error.response?.status === 409) await refresh();
      return null;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const recheck = () => act(async () => {
    await syncProjectForProduction(projectId);
    if (!latest.current.ready) throw new Error("Bitte den aktuellen Korpusstand speichern und anschließend prüfen.");
    await axios.post(`${base}/runs`);
    await refresh();
  }, "Prüfprotokoll aktualisiert.");

  const sync = () => act(async () => {
    await syncProjectForProduction(projectId);
    if (latest.current.enabled && !latest.current.dirty && !latest.current.saving) reloadCabinet();
    await refresh();
  }, "Projektänderungen synchronisiert.");

  const decide = (index, decision) => act(async () => {
    await syncProjectForProduction(projectId);
    if (!latest.current.current) throw new Error("Bitte den aktuellen Korpusstand speichern und erneut prüfen.");
    const result = await saveFindingConfirmation(base, data.run, index, decision);
    setData({ ...data, ...result });
    await refresh();
    return result;
  }, decision.action === "accept" ? "Befund akzeptiert." : "Akzeptanz zurückgenommen.");

  return { data, current, checking, readError, actionError, notice, busy, pending, matchingDocuments,
    reset: () => { setData(null); setReadError(""); setActionError(""); setNotice(""); },
    retry: () => void refresh(undefined, true), recheck, sync, decide,
    canRecheck: ready && ["stale", "unverified"].includes(status) };
}
