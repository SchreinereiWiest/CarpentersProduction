import { StatusIndicator } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { preflightStatuses } from "./preflight-status.js";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import axios from "axios";
import SideBar from "../../../shared/components/sideBar.jsx";
import ProjectBar from "../../../shared/components/projectBar.jsx";
import { getLocalProject } from "../../../shared/offline/local-projects.js";
import { syncProjectForProduction } from "../../../shared/cache/project-cache.js";
import { invalidateProject } from "../../../shared/cache/project-indexed-db.js";
import { clearAufmasWorkspaceCache } from "../measurement/state/workspaceCache.js";
import PreflightProfile from "./PreflightProfile.jsx";
import PreflightReport, { FindingSummary } from "./PreflightReport.jsx";
import { formatDate, newProfile, panelClass, preflightErrorMessage as errorMessage, preflightIsCurrent,
  primaryClass, saveFindingConfirmation, secondaryClass } from "./preflight-ui.js";

function PreflightDashboard({ projectId }) {
  const base = `/api/projects/${projectId}/preflight`;
  const [query] = useSearchParams();
  const linkedRun = query.get("run");
  const linkedFinding = query.get("finding");
  const [data, setData] = useState(null);
  const [localOnly, setLocalOnly] = useState(false);
  const [form, setForm] = useState(null);
  const [formRevision, setFormRevision] = useState(null);
  const [suggestion, setSuggestion] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [report, setReport] = useState(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (signal) => {
    const local = await getLocalProject(projectId);
    if (local?.localOnly) {
      if (!signal?.aborted) setLocalOnly(true);
      return;
    }
    const response = await axios.get(base, { signal, skipOfflineCache: true });
    if (!signal?.aborted) setData(response.data);
  }, [base, projectId]);

  useEffect(() => {
    const controller = new AbortController();
    const update = () => void refresh(controller.signal).catch(error => {
      if (!controller.signal.aborted) {
        setData(null);
        setError(errorMessage(error));
      }
    });
    const onFiles = event => {
      if (event.detail.projectId === projectId || event.detail.fileName === "settings-cnc.json") update();
    };
    update();
    const timer = window.setInterval(update, 15000);
    window.addEventListener("focus", update);
    window.addEventListener("project-file-changed", onFiles);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("project-file-changed", onFiles);
    };
  }, [refresh, projectId]);

  const needsProfile = data?.status === "needsProfile";
  const requestSuggestion = useCallback(async (signal) => {
    const { data } = await axios.get(`${base}/profile-suggestion`, { signal, skipOfflineCache: true });
    return data;
  }, [base]);

  useEffect(() => {
    if (!needsProfile || suggestion) return;
    const controller = new AbortController();
    requestSuggestion(controller.signal).then(result => {
      if (!controller.signal.aborted) setSuggestion(result);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setSuggestion({ profile: newProfile(), sources: {} });
      setError(errorMessage(error));
    });
    return () => controller.abort();
  }, [needsProfile, suggestion, requestSuggestion]);

  const reportId = selectedId ?? (data?.history.some(entry => entry.id === linkedRun) ? linkedRun : data?.run?.id);
  const reportApproval = data?.history.find(run => run.id === reportId)?.acknowledgedAt;
  useEffect(() => {
    if (!reportId) return;
    const controller = new AbortController();
    axios.get(`${base}/runs/${reportId}`, { signal: controller.signal, skipOfflineCache: true })
      .then(({ data }) => setReport(data))
      .catch(error => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [base, reportId, reportApproval]);

  useEffect(() => {
    if (report?.id !== reportId || (!selectedId && !linkedRun)) return;
    const target = !selectedId && linkedFinding != null ? document.getElementById(`preflight-finding-${linkedFinding}`) : null;
    (target ?? document.getElementById("preflight-report"))?.scrollIntoView?.({ block: "start" });
  }, [selectedId, report?.id, reportId, linkedRun, linkedFinding]);

  const act = async (operation, success) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (operation) await operation();
      await refresh();
      setNotice(success);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const executeRun = async () => {
    const { data: result } = await axios.post(`${base}/runs`);
    setSelectedId(result.id);
    setReason("");
  };

  const closeProfile = () => {
    setForm(null);
    setFormRevision(null);
  };

  const save = event => {
    event.preventDefault();
    const profile = form ?? suggestion?.profile ?? newProfile();
    void act(async () => {
      await axios.put(`${base}/profile`, profile, { headers: { "X-Preflight-Profile-Revision": formRevision ?? data.profileRevision } });
      closeProfile();
    }, "Soll-Profil gespeichert.");
  };

  const confirmFinding = (index, decision) => act(async () => {
    await syncProjectForProduction(projectId);
    try {
      const { run } = await saveFindingConfirmation(base, report, index, decision);
      setSelectedId(run.id);
      setReason("");
    } catch (error) {
      if (error.response?.status === 409) await refresh().catch(() => undefined);
      throw error;
    }
  }, decision.action === "accept" ? "Befund akzeptiert und Prüfprotokoll aktualisiert." : "Akzeptanz zurückgenommen und Prüfprotokoll aktualisiert.");

  const importProfile = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await requestSuggestion();
      const previous = form ?? suggestion?.profile ?? data.profile;
      setSuggestion(result);
      setFormRevision(formRevision ?? data.profileRevision);
      setForm({
        ...result.profile,
        tolerance: previous?.tolerance ?? result.profile.tolerance,
        jointGap: previous?.jointGap ?? result.profile.jointGap,
        disabled: previous?.disabled ?? [],
        exceptions: previous?.exceptions ?? []
      });
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const run = () => act(async () => {
    await syncProjectForProduction(projectId);
    await executeRun();
  }, "Prüfprotokoll und Snapshot gespeichert.");

  const release = event => {
    event.preventDefault();
    void act(async () => {
      await syncProjectForProduction(projectId);
      await axios.post(`${base}/runs/${data.run.id}/release`, { reason });
      setSelectedId(data.run.id);
      setReason("");
    }, "Projekt aktiviert und im Management auf Fertigung gesetzt.");
  };

  const restore = entry => {
    if (!window.confirm(`Projektdateien und Planungsdaten auf den Stand vom ${formatDate(entry.createdAt)} zurücksetzen? Der aktuelle Stand wird ersetzt. Anschließend ist eine neue Prüfung erforderlich.`)) return;
    void act(async () => {
      await syncProjectForProduction(projectId);
      await axios.post(`${base}/runs/${entry.id}/restore`, { revision: data.restoreRevision });
      await invalidateProject(projectId);
      clearAufmasWorkspaceCache(projectId);
      closeProfile();
      setSelectedId(entry.id);
    }, "Snapshot wiederhergestellt. Bitte den Projektstand erneut prüfen.");
  };

  const remove = entry => {
    if (!window.confirm(`Prüfprotokoll und Snapshot vom ${formatDate(entry.createdAt)} dauerhaft löschen?`)) return;
    void act(async () => {
      await axios.delete(`${base}/runs/${entry.id}`);
      if (selectedId === entry.id) setSelectedId(null);
    }, "Prüfprotokoll und Snapshot gelöscht.");
  };

  const status = data ? preflightStatuses[data.status] : null;
  const requestsReason = data?.run?.summary.warning > 0 || data?.run?.summary.notCheckable > 0;
  return <div className="mx-auto max-w-6xl space-y-4 px-4 py-6 lg:px-7">
    <header className={panelClass}>
      <p className="text-sm text-gray-400">{data?.projectTitle}</p>
      <h1 className="text-2xl font-semibold">Prüfprotokoll</h1>
      {status && <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div aria-live="polite">
          <StatusIndicator tone={status[2]}>{status[0]}</StatusIndicator>
          <p className="text-sm text-gray-300">{status[1]}</p>
        </div>
        {data.status === "released" && data.projectStatus !== "active" &&
          <Link className={secondaryClass} to={`/Projects/Settings/${projectId}`}>Zu den Projekteinstellungen</Link>}
      </div>}
      {data?.status === "review" && <form className="mt-4 border-t border-gray-700 pt-4" onSubmit={release}>
        {requestsReason && <label className="mt-3 block text-sm text-gray-200">
          Warnungen und offene Prüfgrundlagen mit Begründung bestätigen
          <textarea className="mt-2 block w-full rounded-md border border-gray-600 bg-gray-900 p-2" required maxLength={2000}
            value={reason} onChange={event => setReason(event.target.value)} />
        </label>}
        <button className={`mt-3 ${primaryClass}`} disabled={busy || Boolean(form) || (requestsReason && !reason.trim())} type="submit">Aktiv setzen und zur Fertigung freigeben</button>
      </form>}
      {localOnly && <p className="mt-4 text-sm text-gray-300">Lade dieses lokale Projekt über die Projekteinstellungen hoch, um es zu prüfen.</p>}
      {!data && !localOnly && !error && <p className="mt-4 text-sm text-gray-300">Prüfstatus wird geladen …</p>}
    </header>
    {error && <div role="alert" className="rounded-lg border border-red-800 bg-red-950 p-3 text-red-100">{error}
      {!data && <button className={`ml-3 ${secondaryClass}`} disabled={busy} onClick={() => void act(null, "Prüfstatus aktualisiert.")}>Erneut laden</button>}
    </div>}
    {notice && <p role="status" className="rounded-lg border border-green-800 bg-green-950 p-3 text-green-100">{notice}</p>}
    {data && <>
      {!data.profile && !suggestion && !form && <p className={panelClass}>Soll-Werte werden aus dem Cabinet-Editor geladen …</p>}
      {form || !data.profile ? (form || suggestion) && <PreflightProfile
        draft={form ?? suggestion.profile} onChange={setForm} materials={data.materials} sources={suggestion?.sources}
        onSave={save} onCancel={closeProfile} onImport={() => void importProfile()}
        busy={busy} saved={Boolean(data.profile)} />
        : <section className={`${panelClass} flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <h2 className="text-lg font-semibold">1. Soll-Profil</h2>
            <p className="text-sm text-gray-300">Zwischenfuge {data.profile.innerGap} mm · Korpusstoß {data.profile.jointGap ?? 3} mm · Toleranz {data.profile.tolerance} mm</p>
          </div>
          <button className={secondaryClass} disabled={busy} onClick={() => {
            setFormRevision(data.profileRevision);
            setForm(data.profile);
          }}>Soll-Profil bearbeiten</button>
        </section>}
      <section className={panelClass}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">2. Prüfung ausführen</h2>
            <p className="text-sm text-gray-300">Prüft die gespeicherte Konstruktion und Partlist und legt einen Snapshot an.</p>
          </div>
          <button onClick={() => void run()} disabled={!data.profile || Boolean(form) || busy} className={primaryClass}>
            {data.run ? "Erneut prüfen" : "Prüfung starten"}
          </button>
        </div>
      </section>
      {report && report.id === reportId && <PreflightReport key={report.id} report={report} projectId={projectId}
        materials={data.materials} onError={setError}
        onDecision={!form && report.id === data.run?.id && preflightIsCurrent(data.status) ? confirmFinding : undefined}
        released={data.status === "released"} busy={busy} />}

      <section className={panelClass}>
        <h2 className="text-lg font-semibold">Prüfhistorie</h2>
        {!data.history.length ? <p className="mt-2 text-sm text-gray-300">Noch keine Prüfläufe gespeichert.</p> :
          <ul className="mt-2 divide-y divide-gray-700">
            {data.history.map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-semibold">{formatDate(entry.createdAt)}
                  {entry.id === data.run?.id && " · Letzter Prüflauf"}
                </p>
                <FindingSummary summary={entry.summary} />
              </div>
              <div className="flex flex-wrap gap-2">
                <button className={secondaryClass} aria-pressed={reportId === entry.id} onClick={() => {
                  setSelectedId(entry.id);
                  if (reportId === entry.id) document.getElementById("preflight-report")?.scrollIntoView?.({ block: "start" });
                }}>Bericht öffnen</button>
                <button disabled={busy} className={secondaryClass} onClick={() => restore(entry)}>Wiederherstellen</button>
                <button disabled={busy} className={`${secondaryClass} border-red-700 text-red-200`} onClick={() => remove(entry)}>Löschen</button>
              </div>
            </li>)}
          </ul>}
      </section>
    </>}
  </div>;
}

export default function ProjectPreflightPage() {
  const { projectId } = useParams();
  return <div className="flex h-screen overflow-hidden bg-gray-900 text-white">
    <SideBar selected={2} />
    <main className="min-w-0 flex-1 overflow-y-auto">
      <div className="sticky top-0 z-20 border-b border-gray-700 bg-gray-900"><ProjectBar selected={12} /></div>
      <PreflightDashboard key={projectId} projectId={projectId} />
    </main>
  </div>;
}
