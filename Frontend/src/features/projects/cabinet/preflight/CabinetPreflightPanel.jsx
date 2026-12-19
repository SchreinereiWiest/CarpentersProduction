import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { exceptionFromFinding } from "@Engine/contracts/project/preflight-exceptions.js";
import { findingReference, findingStyles, formatFindingValue, partListFindingUrl, secondaryClass } from "../../preflight/preflight-ui.js";
import PreflightFindingConfirmation from "../../preflight/PreflightFindingConfirmation.jsx";

const reportUrl = projectId => `/Projects/Preflight/${projectId}`;
const filters = [
  ["error", "Fehler"], ["warning", "Warnungen"], ["exception", "Akzeptierte Ausnahmen"],
  ["notCheckable", "Prüfgrundlagen"], ["information", "Informationen"]
];

export function PreflightToggle({ enabled, available, compact, onToggle, unavailableMessage }) {
  return <button type="button" className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs
    disabled:opacity-50 ${enabled ? "border-violet-400 bg-violet-950 text-violet-100" : "border-white/20 text-gray-200 hover:bg-white/10"}`}
    title={available ? "Prüfung anzeigen" : unavailableMessage} aria-label="Prüfung anzeigen" aria-pressed={enabled}
    disabled={!available} onClick={onToggle}>
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M3 4h13v13H3zM6 10l2 2 4-5M15 15l6 6" />
    </svg>
    <span className={compact ? "sr-only" : undefined}>Prüfung anzeigen</span>
  </button>;
}

function FindingPopover({ projectId, runId, selection, finding, cluster, markerId, current, released, checking, error, canRecheck,
  onOpen, onClose, onDecision, onRecheck }) {
  const box = useRef(null);
  const closeButton = useRef(null);
  const labelId = useId();
  const { index, trigger } = selection;
  const { label, color } = findingStyles[finding.severity];
  const anchorId = cluster && markerId(cluster.key);
  const actionable = finding.severity === "exception" || exceptionFromFinding(finding);

  useLayoutEffect(() => {
    const node = box.current;
    const marker = anchorId && document.getElementById(anchorId);
    const anchor = marker?.querySelector("circle") ?? trigger;
    const move = () => {
      if (!anchor?.isConnected) return;
      const rect = anchor.getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      const width = document.documentElement.clientWidth || window.innerWidth;
      const height = document.documentElement.clientHeight || window.innerHeight;
      const padding = 8;
      let left = (rect.left + rect.right - bounds.width) / 2;
      const below = rect.bottom + padding;
      const above = rect.top - padding - bounds.height;
      let top = below + bounds.height <= height - padding ? below : above;
      if (top < padding) {
        const right = rect.right + padding;
        const leftOfAnchor = rect.left - bounds.width - padding;
        if (right + bounds.width <= width - padding || leftOfAnchor >= padding) {
          left = right + bounds.width <= width - padding ? right : leftOfAnchor;
          top = (rect.top + rect.bottom - bounds.height) / 2;
        }
      }
      node.style.left = `${Math.max(padding, Math.min(width - bounds.width - padding, left))}px`;
      node.style.top = `${Math.max(padding, Math.min(height - bounds.height - padding, top))}px`;
    };
    const closeOutside = event => {
      if (!node.contains(event.target) && !event.target.closest?.("[data-preflight-list-item]")) onClose();
    };
    const escape = event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose(true);
    };
    const svg = marker?.ownerSVGElement;
    const transforms = svg && new MutationObserver(move);
    transforms?.observe(svg, { attributes: true, attributeFilter: ["viewBox"] });
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(move) : null;
    resize?.observe(node);
    if (svg) resize?.observe(svg);
    move();
    closeButton.current?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", move);
    window.addEventListener("scroll", move, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", move);
      window.removeEventListener("scroll", move, true);
      transforms?.disconnect();
      resize?.disconnect();
    };
  }, [anchorId, index, onClose, trigger]);

  const reference = findingReference(finding.object);
  const measurements = [
    ["Soll", finding.expected], ["Ist", finding.actual], ["Toleranz", finding.tolerance]
  ].filter(([, value]) => value != null && value !== "");
  return createPortal(<section ref={box} role="dialog" aria-labelledby={labelId}
    className="fixed z-100 max-h-[calc(100dvh-1rem)] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-gray-600 bg-gray-900 p-3 text-sm text-gray-100 shadow-xl"
    onClick={event => event.stopPropagation()}>
    <header className="flex items-start justify-between gap-2">
      <div>
        <p className="text-xs text-gray-300"><span style={{ color }}>{label}</span> · {finding.ruleId} · {finding.group}</p>
        <h2 className="font-semibold" id={labelId}>{finding.title}</h2>
      </div>
      <button ref={closeButton} type="button" onClick={() => onClose(true)} aria-label="Befund schließen"
        className="size-8 shrink-0 rounded border border-gray-600 text-lg hover:bg-gray-800">×</button>
    </header>
    {cluster?.entries.length > 1 && <div className="mt-2 flex flex-wrap gap-1" aria-label="Befunde an dieser Stelle" role="group">
      {cluster.entries.map((entry, position) => <button key={entry.index} type="button" aria-pressed={entry.index === index}
        onClick={() => onOpen(entry.index, trigger)} className="min-h-8 min-w-8 rounded border border-gray-600 px-2 aria-pressed:bg-violet-900"
        aria-label={`Befund ${position + 1} · ${entry.finding.title}`}>{position + 1}</button>)}
    </div>}
    <div className="mt-2 space-y-2 break-words">
      <p className="text-xs text-gray-300">{!current ? "Prüfstand veraltet" :
        finding.severity === "exception" ? "Als Ausnahme anerkannt" : actionable ? "Offen" : "Nicht bestätigbar"}</p>
      {reference && <p className="text-xs text-gray-300">{reference}</p>}
      {measurements.length > 0 && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {measurements.map(([key, value]) => <div key={key} className="contents">
          <dt className="text-gray-300">{key}</dt>
          <dd className="min-w-0">{formatFindingValue(value)}{typeof value === "number" && (finding.unit || key === "Toleranz") ? ` ${finding.unit ?? "mm"}` : ""}</dd>
        </div>)}
      </dl>}
      {finding.hint && <p>{finding.hint}</p>}
      {finding.exceptionReason && <p className="text-violet-200">Begründung · {finding.exceptionReason}</p>}
      {finding.exceptions?.map((reason, i) => <p key={i} className="text-amber-200">{reason}</p>)}
    </div>
    <div className="mt-3 space-y-2 border-t border-gray-700 pt-3">
      {current && actionable && <PreflightFindingConfirmation finding={finding} released={released} busy={checking} onDecision={onDecision} />}
      {error && <p role="alert" className="text-red-200">{error}</p>}
      {canRecheck && <button className={secondaryClass} type="button" disabled={checking} onClick={onRecheck}>Erneut prüfen</button>}
      <div className="flex flex-wrap gap-x-3 gap-y-2 text-blue-200">
        {(finding.object.pid || finding.ruleId === "DATA-02" || finding.group === "Partlist") &&
          <Link className="underline" to={partListFindingUrl(projectId, finding.object.pid)}>In Partlist öffnen</Link>}
        <Link className="underline" to={`${reportUrl(projectId)}?${new URLSearchParams({ run: runId, finding: index })}`}>Im Prüfprotokoll öffnen</Link>
      </div>
    </div>
  </section>, document.body);
}

export default function CabinetPreflightPanel({ projectId, preflight, findings, selection, cluster, markerId,
  onOpen, onClose, dirty, saving, floatingTools, reloadCabinet }) {
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState("");
  const listId = useId();
  const { data, current, canRecheck, busy, pending, matchingDocuments, readError, actionError, notice, checking } = preflight;
  const status = data?.status;
  const summary = data?.run?.summary;
  const list = findings.map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => !filter || finding.severity === filter || (filter === "notCheckable" && finding.group === "Grundlagen"));
  const statusText = dirty ? "Änderungen noch nicht geprüft. Bitte zuerst speichern." :
    saving ? "Konstruktion wird gespeichert …" :
      readError ? "Prüfstand konnte nicht geladen werden." :
        checking || !data ? "Prüfstand wird geladen …" :
          pending ? "Projektänderungen warten auf Synchronisierung." :
            status === "needsProfile" ? "Soll-Profil fehlt." :
              !matchingDocuments ? "Die Zeichnung entspricht einem älteren Dateistand." :
                status === "stale" ? "Prüfstand veraltet. Bitte erneut prüfen." :
                  status === "unverified" ? "Der gespeicherte Projektstand wurde noch nicht geprüft." : null;

  return <>
    <div className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-1 ${floatingTools ? "bottom-14" : "top-2"}`}>
      <section aria-label="Prüfung im Cabinet-Editor" className="pointer-events-auto w-max min-w-0 max-w-[min(100%,25rem)] space-y-1.5 rounded-lg border border-gray-700 bg-gray-900/95 p-2 text-xs text-gray-100 shadow">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => {
            if (expanded) onClose();
            setExpanded(!expanded);
          }} className="min-h-8 rounded border border-gray-600 px-2 hover:bg-gray-800">
            Befunde{summary && ` (${findings.length})`}
          </button>
          {summary && <p className="text-gray-200">
            {summary.error ?? 0} Fehler · {summary.warning ?? 0} Warnungen · {summary.exception ?? 0} akzeptiert
          </p>}
          {canRecheck && <button type="button" onClick={preflight.recheck} disabled={busy} className={secondaryClass}>
            {status === "unverified" ? "Prüfung starten" : "Erneut prüfen"}
          </button>}
        </div>
        <div aria-live="polite">
          {busy ? "Prüfstand wird aktualisiert …" : notice}
          {statusText && <p className="text-amber-200">{statusText}</p>}
        </div>
        {!dirty && !saving && pending && !readError && <button type="button" onClick={preflight.sync} disabled={busy} className={secondaryClass}>Synchronisieren</button>}
        {!dirty && !saving && data && !checking && !readError && !pending && !matchingDocuments && status !== "needsProfile" &&
          <button type="button" onClick={reloadCabinet} disabled={busy} className={secondaryClass}>Konstruktion neu laden</button>}
        {status === "needsProfile" && <Link className="text-blue-200 underline" to={reportUrl(projectId)}>Soll-Profil im Prüfprotokoll festlegen</Link>}
        {readError && <p role="alert" className="text-red-200">{readError} <button type="button" className="underline" onClick={preflight.retry}>Erneut laden</button></p>}
        {actionError && !selection && <p role="alert" className="text-red-200">{actionError}</p>}
        <div id={listId} hidden={!expanded}>
          <label className="flex items-center gap-2">
            Befunde filtern
            <select className="min-h-8 rounded border border-gray-600 bg-gray-950 px-2" value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="">Alle Befunde</option>
              {filters.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
          </label>
          <ul className="mt-1 max-h-[min(34dvh,15rem)] overflow-y-auto overscroll-contain">
            {list.map(({ finding, index }) => {
              const { label, color } = findingStyles[finding.severity];
              return <li key={index} className="border-t border-gray-800">
                <button type="button" data-preflight-list-item className="min-h-10 w-full px-2 py-1 text-left hover:bg-gray-800"
                  aria-expanded={index === selection?.index} onClick={event => onOpen(index, event.currentTarget, true)}>
                  <span style={{ color }}>{label}</span> · {finding.title}
                  {findingReference(finding.object) && <span className="block truncate text-gray-300">{findingReference(finding.object)}</span>}
                </button>
              </li>;
            })}
            {!list.length && <li className="py-2 text-gray-300">{filter ? "Keine Befunde für diesen Filter." :
              summary ? "Keine Abweichungen gefunden." : "Noch keine Befunde verfügbar."}</li>}
          </ul>
        </div>
      </section>
    </div>
    {selection && <FindingPopover key={`${data.run.id}:${selection.index}`} projectId={projectId} runId={data.run.id} selection={selection} finding={findings[selection.index]}
      cluster={cluster} markerId={markerId} current={current} released={status === "released"} checking={busy} error={actionError}
      canRecheck={canRecheck} onOpen={onOpen} onClose={onClose} onRecheck={preflight.recheck}
      onDecision={async decision => { if (await preflight.decide(selection.index, decision)) onClose(true); }} />}
  </>;
}
