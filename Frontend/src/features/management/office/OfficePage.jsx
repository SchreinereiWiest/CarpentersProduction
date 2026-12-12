import { EmptyState, PageHeader, StatusIndicator } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { dateInBerlin } from "@Engine/management/utils/dates.mjs";
import { useAuth } from "../../../app/providers/AuthContext.js";
import PaperlessDocumentViewer from "../../../shared/components/PaperlessDocumentViewer.jsx";
import WorkAssignmentModal from "../../assignments/WorkAssignmentModal.jsx";
import { assignmentStatuses } from "../../assignments/workAssignmentApi.js";
import { ConfirmMoneyForm, Field, OfficeDialog, PlanDetail, PlanForm, ReminderForm, SourceLink } from "./OfficeDialogs.jsx";
import { useOfficeSave } from "./useOfficeSave.js";
import { btn, card, customerLabel, euro, field, germanDate, officeApi, primary, problem, statuses } from "./officeApi.js";

const pageSize = 25;
const sections = { overview: "Übersicht", documents: "Belege & Aufgaben", liquidity: "Liquidität" };
const groups = {
  active: "Alle offenen Belege", inbox: "Im Eingang / nicht zugewiesen", assigned: "Zugewiesen / offen",
  working: "In Bearbeitung / blockiert", completed: "Erledigt"
};
const receiptStatuses = { inbox: "Im Eingang", linked: "Zugeordnet", dismissed: "Ausgeblendet", processing: "In Verarbeitung" };
const commercialStatuses = { sent: "Versendet", accepted: "Angenommen" };
const repeatLabels = { 1: "Monatlich", 3: "Quartalsweise", 12: "Jährlich" };
const linkClass = "ui-link text-sm";
const gridCard = `${card} flex flex-wrap items-start justify-between gap-3 p-3`;
const isoToday = () => dateInBerlin(new Date());
const plusDays = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const initialRange = () => ({ start: isoToday(), end: plusDays(isoToday(), 29) });
const plusYear = date => {
  const year = Number(date.slice(0, 4)) + 1;
  return `${year}${date.endsWith("02-29") ? "-02-28" : date.slice(4)}`;
};
const planPath = id => `/plans/${encodeURIComponent(id)}`;

function useOfficeData(path, params, revision) {
  const serialized = JSON.stringify(params);
  const key = `${path}${serialized}${revision}`;
  const [result, setResult] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    officeApi("get", path, { signal: controller.signal, params: JSON.parse(serialized) })
      .then(data => { if (!controller.signal.aborted) setResult({ key, data }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ key, error: problem(error) }); });
    return () => controller.abort();
  }, [path, serialized, key]);
  return result.key === key ? result : {};
}

function Results({ result, empty, children }) {
  if (result.error) return <p role="alert" className="ui-alert text-sm">{result.error}</p>;
  if (!result.data) return <p role="status" className="text-sm text-slate-400">Wird geladen …</p>;
  if (empty && !result.data.rows?.length) return <EmptyState>{empty}</EmptyState>;
  return children(result.data);
}

function Pager({ offset, setOffset, hasMore }) {
  if (!offset && !hasMore) return null;
  return <div className="flex items-center gap-2 text-sm"><button type="button" className={btn} disabled={!offset} onClick={() => setOffset(offset - pageSize)}>Zurück</button><span>Seite {offset / pageSize + 1}</span><button type="button" className={btn} disabled={!hasMore} onClick={() => setOffset(offset + pageSize)}>Weiter</button></div>;
}

function TaskList({ rows, onTask }) {
  return <ul className="space-y-2">{rows.map(task => <li key={task.id} className={gridCard}>
    <div><button type="button" onClick={() => onTask(task.id)} className="text-left font-medium hover:underline">{task.title}</button>
      <p className="text-sm text-slate-400">{assignmentStatuses[task.status]} · {task.assignees.map(person => person.name).join(", ")}{task.isPrivate ? " · Privat" : ""}</p></div>
    {task.dueDate && <span className="text-sm text-slate-300">Fällig {germanDate(task.dueDate)}</span>}
  </li>)}</ul>;
}

function Metric({ label, value, onClick, note }) {
  const content = <><span className="block text-sm text-slate-300">{label}</span><strong className="mt-1 block text-2xl tabular-nums">{value}</strong>{note && <span className="mt-1 block text-xs text-slate-400">{note}</span>}</>;
  return onClick ? <button type="button" onClick={onClick} className={`${card} p-3 text-left hover:bg-slate-700`}>{content}</button>
    : <div className={`${card} p-3`}>{content}</div>;
}

function Overview({ revision, navigate, onTask, onPlan }) {
  const result = useOfficeData("/overview", {}, revision);
  return <Results result={result}>{data => <>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Offene Büroaufträge" value={data.taskCount} onClick={() => navigate("documents", "tasks", "active")} />
      <Metric label="Offene Eingangsbelege" value={data.receiptCount} onClick={() => navigate("documents", "receipts", "active")} />
      <Metric label="Erwartete Einnahmen · 30 Tage" value={euro(data.income)} onClick={() => navigate("liquidity", "", "planned", "income")} />
      <Metric label="Geplante Ausgaben · 30 Tage" value={euro(data.expense)} onClick={() => navigate("liquidity", "", "planned", "expense")} />
    </div>
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="space-y-2"><h2 className="font-semibold">Als Nächstes zu erledigen</h2>{data.tasks.length ? <TaskList rows={data.tasks} onTask={onTask} /> : <p className="text-sm text-slate-400">Keine offenen Büroaufträge.</p>}</section>
      <section className="space-y-2"><h2 className="font-semibold">Überfällige Zahlungstermine</h2>
        {data.overdueRows.length ? <ul className="space-y-2">{data.overdueRows.map(plan => <li key={plan.id} className={gridCard}>
          <div><button type="button" onClick={() => onPlan(plan.id)} className="text-left font-medium hover:underline">{plan.title}</button><p className="text-sm text-slate-400">{germanDate(plan.dueDate)}{plan.sourceIssue ? " · Prüfung erforderlich" : ""}</p></div><span>{euro(plan.remaining)}</span>
        </li>)}</ul> : <p className="text-sm text-slate-400">Keine überfälligen offenen Zahlungen.</p>}
        {!!data.overdueRows.length && <button type="button" className={linkClass} onClick={() => navigate("liquidity", "", "overdue")}>Alle überfälligen Termine</button>}
      </section>
    </div>
    <p className="text-xs text-slate-400">Stand {new Date(data.updatedAt).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}</p>
  </>}</Results>;
}

function Documents({ mode, filter, revision, navigate, onTask, onSource, onPlan, onPreview, crm }) {
  const [offset, setOffset] = useState(0);
  const result = useOfficeData(`/${mode}`, { filter, offset }, revision);
  return <section className="space-y-3">
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Arbeitsliste"><select className={field} value={mode} onChange={event => navigate("documents", event.target.value, "active")}>
        <option value="receipts">Eingangsbelege</option><option value="tasks">Büroaufträge</option>{crm && <option value="invoices">Freigegebene Ausgangsrechnungen</option>}
      </select></Field>
      {mode !== "invoices" && <Field label="Status"><select className={field} value={filter} onChange={event => navigate("documents", mode, event.target.value)}>
        {Object.entries(mode === "receipts" ? groups : { active: "Offen", completed: "Erledigt" }).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></Field>}
      {mode === "tasks" && <button type="button" className={primary} onClick={() => onTask(null, null, true)}>+ Büroauftrag</button>}
    </div>
    <Results result={result}>{data => <>
      {mode === "receipts" && <p className={`text-xs ${data.syncFailed ? "text-amber-300" : "text-slate-400"}`}>
        {data.paperlessEnabled ? data.lastSyncAt ? `Letzter Paperless-Abgleich ${new Date(data.lastSyncAt).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}` : "Kein Paperless-Abgleich erfasst" : "Paperless-Abgleich nicht aktiv"}
        {data.syncFailed && " · Der letzte Abgleich meldete einen Fehler."}
      </p>}
      {!data.rows.length && <EmptyState>Für diesen Filter sind keine Einträge vorhanden.</EmptyState>}
      {mode === "tasks" ? <TaskList rows={data.rows} onTask={onTask} /> : <ul className="space-y-2">{data.rows.map(doc => <li key={doc.id} className={gridCard}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words font-medium">{[doc.documentNumber, doc.title].filter(Boolean).join(" · ")}</span>
            <StatusIndicator tone={doc.status === "linked" || doc.status === "accepted" ? "success" : "neutral"}>
              {receiptStatuses[doc.status] ?? commercialStatuses[doc.status] ?? doc.status}
            </StatusIndicator>
          </div>
          {doc.fileName && doc.fileName !== doc.title && <p className="break-words text-xs text-slate-400">{doc.fileName}</p>}
          <p className="text-sm text-slate-300">{[doc.correspondent || customerLabel(doc.customer), doc.project?.title, mode === "receipts" ? `Eingang ${germanDate(doc.receivedAt)}` : `Fällig ${germanDate(doc.dueAt)}`, mode === "invoices" ? euro(doc.totals?.gross) : null].filter(Boolean).join(" · ")}</p>
          {mode === "receipts" && <p className="text-sm text-slate-400">
            {doc.remoteCreatedAt ? `Belegdatum ${germanDate(doc.remoteCreatedAt)} · ` : ""}Auftrag {doc.assignment ? assignmentStatuses[doc.assignment.status] : "nicht zugewiesen"}{doc.assignment?.dueDate ? ` · Auftragsfrist ${germanDate(doc.assignment.dueDate)}` : ""}{doc.assignment?.assignees.length ? ` · ${doc.assignment.assignees.map(person => person.name).join(", ")}` : ""}
          </p>}
          {mode === "invoices" && doc.assignment && <p className="text-sm text-slate-400">Auftrag {assignmentStatuses[doc.assignment.status]} · {doc.assignment.assignees.map(person => person.name).join(", ")}</p>}
          <p className="text-sm text-slate-400">{doc.plan?.cancelled ? "Planung storniert" : doc.plan || doc.planId ? "Planung vorhanden" : "Ohne Planung"}{doc.plan && ` · Fällig ${germanDate(doc.plan.dueDate)} · ${euro(doc.plan.amount)}`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {mode === "receipts" ? <>
            <button type="button" className={btn} onClick={() => onPreview(doc)}>Beleg öffnen</button>
            <button type="button" className={btn} onClick={() => onTask(doc.assignment?.id, { kind: "paperless_document", id: doc.id, title: doc.title })}>{doc.assignment ? "Auftrag öffnen" : "Zuweisen"}</button>
          </> : <>
            <Link className={btn} to={`/Belege/${doc.id}`}>Rechnung öffnen</Link>
            {(doc.assignment || doc.canAssign) && <button type="button" className={btn} onClick={() => onTask(doc.assignment?.id, { kind: "commercial_document", id: doc.id, title: doc.title })}>{doc.assignment ? "Auftrag öffnen" : "Zuweisen"}</button>}
          </>}
          {doc.plan || doc.planId ? <button type="button" className={btn} onClick={() => onPlan(doc.plan?.id || doc.planId)}>Planung öffnen</button>
            : doc.status !== "dismissed" && <>
              <button type="button" className={primary} onClick={() => onSource(mode === "receipts" ? "paperless" : "commercial", doc.id)}>{mode === "receipts" ? "Als Ausgabe planen" : "Als Einnahme planen"}</button>
              {mode === "receipts" && <button type="button" className={btn} onClick={() => onSource("paperless", doc.id, true)}>Vorhandene Ausgabe verknüpfen</button>}
            </>}
        </div>
      </li>)}</ul>}
      <Pager offset={offset} setOffset={setOffset} hasMore={data.hasMore} />
    </>}</Results>
  </section>;
}

function Liquidity({ filter, kind, revision, navigate, onPlan, onDialog }) {
  const [range, setRange] = useState(initialRange);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("asc");
  const result = useOfficeData("/plans", { ...range, filter, kind, offset, search, sort }, revision);
  function rangeTo(end) {
    setRange({ start: isoToday(), end });
    setOffset(0);
  }
  function changeRange(fieldName, value) {
    if (!value) return;
    setRange(current => ({ ...current, [fieldName]: value }));
    setOffset(0);
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-end gap-2">
      <button type="button" className={primary} onClick={() => onDialog({ type: "form", mode: "create", initial: { kind: "income" } })}>+ Einnahme</button>
      <button type="button" className={primary} onClick={() => onDialog({ type: "form", mode: "create", initial: { kind: "expense" } })}>+ Ausgabe</button>
      <button type="button" className={btn} onClick={() => onDialog({ type: "form", mode: "series" })}>+ Wiederholung</button>
      <button type="button" className={btn} onClick={() => onDialog({ type: "series" })}>Wiederholungen</button>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      {[30, 90].map(days => <button key={days} type="button" className={btn} onClick={() => rangeTo(plusDays(isoToday(), days - 1))}>{days} Tage</button>)}
      <button type="button" className={btn} onClick={() => rangeTo(plusYear(isoToday()))}>12 Monate</button>
      <Field label="Von"><input className={field} type="date" value={range.start} onChange={e => changeRange("start", e.target.value)} /></Field>
      <Field label="Bis"><input className={field} type="date" value={range.end} onChange={e => changeRange("end", e.target.value)} /></Field>
    </div>
    <Results result={result}>{data => <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="Erfasster Ist-Stand" value={euro(data.actual)} note={data.openingBalance ? `Startbestand ${euro(data.openingBalance.amount)} am ${germanDate(data.openingBalance.date)} · Manuell, nicht abgeglichen · ${data.openingBalance.note}` : "Kein Startbestand erfasst"} onClick={() => onDialog({ type: "balance", balance: data.openingBalance })} />
        <Metric label="Erwartete Einnahmen" value={euro(data.income)} />
        <Metric label="Erwartete Ausgaben" value={euro(data.expense)} />
        <Metric label="Prognostizierter Endbestand" value={euro(data.projected)} />
        <Metric label="Überfällige offene Zahlungen" value={euro(data.overdue)} onClick={() => navigate("liquidity", "", "overdue", kind)} />
      </div>
      {!!data.reviewCount && <button type="button" className="text-left text-sm text-amber-300 underline" onClick={() => navigate("liquidity", "", "review", kind)}>{data.reviewCount} offene Posten mit Prüfbedarf aus der Prognose ausgesetzt</button>}
      {!!data.flow.length && <details className={`${card} p-3`}>
        <summary className="cursor-pointer">Kumulierter Bestandsverlauf</summary>
        <table className="mt-2 w-full text-left text-xs sm:text-sm">
          <thead><tr><th>Termin</th><th>Einnahmen</th><th>Ausgaben</th><th>Bestand</th></tr></thead>
          <tbody>{data.flow.map(row => <tr key={row.date} className="border-t border-slate-700"><td className="py-2">{germanDate(row.date)}</td><td>{euro(row.income)}</td><td>{euro(row.expense)}</td><td>{euro(row.balance)}</td></tr>)}</tbody>
        </table>
      </details>}
      <p className="text-xs text-slate-400">Stand {new Date(data.updatedAt).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}</p>
    </>}</Results>
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Zahlungsart"><select className={field} value={kind} onChange={event => { setOffset(0); navigate("liquidity", "", filter, event.target.value); }}>
        <option value="">Alle Zahlungsarten</option><option value="income">Einnahmen</option><option value="expense">Ausgaben</option>
      </select></Field>
      <Field label="Zahlungsstatus"><select className={field} value={filter} onChange={event => { setOffset(0); navigate("liquidity", "", event.target.value, kind); }}>
        <option value="all">Alle Zahlungen</option><option value="planned">Offene Planungen</option><option value="actual">Ist-Zahlung erfasst</option><option value="overdue">Überfällig</option><option value="review">Prüfung erforderlich</option><option value="cancelled">Storniert</option>
      </select></Field>
      <Field label="Suche"><input className={field} value={search} maxLength={120} onChange={e => { setSearch(e.target.value); setOffset(0); }} /></Field>
      <Field label="Termine sortieren"><select className={field} value={sort} onChange={event => { setSort(event.target.value); setOffset(0); }}><option value="asc">Früheste zuerst</option><option value="desc">Späteste zuerst</option></select></Field>
    </div>
    <Results result={result} empty="Keine Zahlungen für diesen Zeitraum und Filter.">{data => <>
      <ul className="space-y-2">{data.rows.map(plan => <li key={plan.id} className={gridCard}>
        <div><button type="button" className="text-left font-medium hover:underline" onClick={() => onPlan(plan.id)}>{plan.title}</button>
          <p className="text-sm text-slate-400">{plan.kind === "income" ? "Einnahme" : "Ausgabe"} · {germanDate(plan.expectedDate || plan.dueDate)} · {statuses[plan.status]}{plan.occurrenceDate ? " · Wiederkehrend" : ""}{plan.counterparty ? ` · ${plan.counterparty}` : ""}</p>
          <p className="text-xs text-slate-400">{plan.payments.length ? `Ist erfasst ${euro(plan.paid)}` : "Keine Ist-Zahlung erfasst"} · Buchhaltung unbekannt</p>
          {plan.sourceIssue && Number(plan.remaining) > 0 && <p className="text-xs text-amber-300">{plan.sourceIssue}</p>}
        </div>
        <div className="text-sm tabular-nums"><div>{euro(plan.amount)} · Rest {euro(plan.remaining)}</div>
          <div className="flex flex-wrap gap-2">{plan.sourceHref && <SourceLink href={plan.sourceHref}>Beleg</SourceLink>}{plan.projectId && <Link className={linkClass} to={`/Projects/${plan.projectId}`}>Projekt</Link>}</div>
        </div>
      </li>)}</ul>
      <Pager offset={offset} setOffset={setOffset} hasMore={data.hasMore} />
    </>}</Results>
  </section>;
}

function SeriesRow({ series, refresh }) {
  const [end, setEnd] = useState(series.repeatUntil?.slice(0, 10) || "");
  const [message, setMessage] = useState("");
  const { busy, error, save } = useOfficeSave(result => {
    if (result.created === undefined) refresh();
    else setMessage(`${result.created} Fälligkeitsaufträge erstellt.`);
  });
  const path = `/series/${series.id}`;
  return <li className="space-y-2 py-3">
    <p>{series.title} · {euro(series.amount)}</p>
    <p className="text-sm text-slate-400">{repeatLabels[series.repeatMonths]} ab {germanDate(series.date)}</p>
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      void save("patch", path, { version: series.version, repeatUntil: end });
    }}>
      <Field label="Serienende"><input className={field} type="date" min={series.date.slice(0, 10)} value={end} onChange={event => setEnd(event.target.value)} /></Field>
      <button className={btn} disabled={busy || end === (series.repeatUntil?.slice(0, 10) || "")}>Ende speichern</button>
    </form>
    {series.reminderAssigneeId && <button type="button" className={btn} disabled={busy} onClick={() => save("post", `${path}/reminders`)}>Aufträge für die nächsten 30 Tage erzeugen</button>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {message && <p role="status" className="text-sm text-slate-300">{message}</p>}
  </li>;
}

function SeriesDialog({ onClose, revision, refresh }) {
  const [offset, setOffset] = useState(0);
  const result = useOfficeData("/series", { offset }, revision);
  return <OfficeDialog title="Wiederholungen" onClose={onClose}><Results result={result} empty="Keine Wiederholungen eingerichtet.">{data => <>
    <ul className="mb-3 divide-y divide-slate-700">{data.rows.map(series => <SeriesRow key={series.id} series={series} refresh={refresh} />)}</ul>
    <Pager offset={offset} setOffset={setOffset} hasMore={data.hasMore} />
  </>}</Results></OfficeDialog>;
}

function LinkReceipt({ source, onClose, onSaved }) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const result = useOfficeData(`/source/paperless/${source.sourceId}`, { search }, 0);
  const { busy, error, save } = useOfficeSave(onSaved);
  const selectedRow = result.data?.matches.find(row => row.id === selected);
  return <OfficeDialog title="Vorhandene Ausgabe verknüpfen" onClose={onClose} busy={busy}>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      if (selectedRow) void save("post", `${planPath(selected)}/document`, { sourceId: source.sourceId, version: selectedRow.version });
    }}>
      <p className="text-sm text-slate-300">{source.title}</p>
      <Field label="Ausgabe suchen"><input className={field} value={search} onChange={e => { setSearch(e.target.value); setSelected(""); }} /></Field>
      <Results result={result}>{data => <Field label={search ? "Suchergebnisse" : "Vorgeschlagene Ausgaben"}>
        <select className={field} required value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">Ausgabe auswählen</option>{data.matches.map(row => <option key={row.id} value={row.id}>{row.title} · {euro(row.amount)} · {germanDate(row.dueDate)}</option>)}
        </select>
      </Field>}</Results>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      <button className={primary} disabled={busy || !selectedRow}>Verknüpfung bestätigen</button>
    </form>
  </OfficeDialog>;
}

function SourceDialog({ type, id, link, onClose, onSaved, onPlan }) {
  const result = useOfficeData(`/source/${type}/${id}`, {}, 0);
  if (!result.data) return <OfficeDialog title="Belegplanung" onClose={onClose}><Results result={result}>{() => null}</Results></OfficeDialog>;
  const source = result.data;
  if (source.planId || !source.eligible) return <OfficeDialog title="Belegplanung" onClose={onClose}>
    {source.planId ? <button type="button" className={primary} onClick={() => onPlan(source.planId)}>Planung öffnen</button> : <p>Der Beleg ist derzeit für die Finanzplanung nicht freigegeben.</p>}
  </OfficeDialog>;
  return link ? <LinkReceipt source={source} onClose={onClose} onSaved={onSaved} />
    : <PlanForm mode="create" initial={source} onClose={onClose} onSaved={onSaved} />;
}

function EditPlan({ plan, onClose, onSaved }) {
  const review = Boolean(plan.sourceId && plan.source === "commercial");
  if (review) return <ReviewPlan plan={plan} onClose={onClose} onSaved={onSaved} />;
  return <PlanForm mode="edit" initial={plan} review={plan.sourceIssue && plan.sourceId ? { source: plan.source } : null} onClose={onClose} onSaved={onSaved} />;
}

function ReviewPlan({ plan, onClose, onSaved }) {
  const result = useOfficeData(`/source/${plan.source}/${plan.sourceId}`, {}, 0);
  if (!result.data) return <OfficeDialog title="Quellbeleg prüfen" onClose={onClose}><Results result={result}>{() => null}</Results></OfficeDialog>;
  const source = result.data;
  return <PlanForm mode="edit" review={source.eligible ? source : null} initial={source.eligible ? {
    ...plan, amount: source.requiresNetOfAdvances && !plan.sourceIssue ? plan.amount : source.amount, dueDate: plan.sourceIssue ? source.dueDate || plan.dueDate : plan.dueDate
  } : plan} onClose={onClose} onSaved={onSaved} />;
}

export default function OfficePage() {
  const [params, setParams] = useSearchParams();
  const [revision, refresh] = useState(0);
  const [activeDialog, setDialog] = useState(null);
  const [preview, setPreview] = useState(null);
  const { user } = useAuth();
  const crm = Boolean(user?.features?.includes("crm"));
  const section = Object.hasOwn(sections, params.get("view")) ? params.get("view") : "overview";
  const mode = ["receipts", "tasks", ...(crm ? ["invoices"] : [])].includes(params.get("list")) ? params.get("list") : "receipts";
  const filter = params.get("filter") || (section === "liquidity" ? "all" : "active");
  const kind = params.get("kind") || "";
  const document = params.get("document");
  const fromSource = params.get("source");
  const dialog = activeDialog || (document && ["commercial", "paperless"].includes(fromSource)
    ? { type: "source", source: fromSource, id: document } : null);
  const update = () => refresh(value => value + 1);
  function navigate(view, list, status, kind) {
    setParams({ view, ...(list ? { list } : {}), ...(status ? { filter: status } : {}), ...(kind ? { kind } : {}) });
  }
  function close() {
    setDialog(null);
    if (document) setParams({ view: section, ...(section === "documents" ? { list: mode } : {}) }, { replace: true });
  }
  const openPlan = id => setDialog({ type: "detail", id });
  const task = (id, source, create = false) => setDialog({ type: "assignment", id, source, create });
  const source = (type, id, link = false) => setDialog({ type: "source", source: type, id, link });
  const saved = result => {
    update();
    if (result.id && !(dialog?.type === "form" && dialog.mode === "series")) openPlan(result.id);
    else close();
  };
  return <div className="space-y-4">
    <PageHeader title="Büro" actions={<button type="button" className={btn} onClick={update}>Aktualisieren</button>} />
    <nav aria-label="Büroansichten" className="flex flex-wrap gap-2">
      {Object.entries(sections).map(([id, label]) => <button key={id} type="button" aria-current={section === id ? "page" : undefined} onClick={() => navigate(id)} className="ui-nav-link rounded-md px-3 py-2 text-sm font-medium">{label}</button>)}
    </nav>
    {section === "overview" && <Overview revision={revision} navigate={navigate} onTask={task} onPlan={openPlan} />}
    {section === "documents" && <Documents key={`${mode}-${filter}`} mode={mode} filter={filter} revision={revision} navigate={navigate} onTask={task} onSource={source} onPlan={openPlan} onPreview={setPreview} crm={crm} />}
    {section === "liquidity" && <Liquidity revision={revision} filter={filter} kind={kind} navigate={navigate} onPlan={openPlan} onDialog={setDialog} />}
    {preview && <PaperlessDocumentViewer document={preview} contentUrl={`/api/paperless/documents/${preview.id}/content`} onClose={() => setPreview(null)} />}
    {dialog?.type === "assignment" && <WorkAssignmentModal assignmentId={dialog.id} source={dialog.source} isOffice={dialog.create} defaultPrivate={false} onClose={close} onChanged={update} />}
    {dialog?.type === "source" && <SourceDialog type={dialog.source} id={dialog.id} link={dialog.link} onClose={close} onSaved={saved} onPlan={openPlan} />}
    {dialog?.type === "form" && <PlanForm {...dialog} onClose={close} onSaved={saved} />}
    {dialog?.type === "detail" && <DetailLoader key={`${dialog.id}-${revision}`} id={dialog.id} onClose={close} onSaved={saved} onTask={task}
      onEdit={plan => setDialog({ type: "edit", plan })} onPayment={plan => setDialog({ type: "payment", plan })} onReminder={plan => setDialog({ type: "reminder", plan })} />}
    {dialog?.type === "edit" && <EditPlan plan={dialog.plan} onClose={close} onSaved={saved} />}
    {["balance", "payment"].includes(dialog?.type) && <ConfirmMoneyForm {...dialog} onClose={close} onSaved={saved} />}
    {dialog?.type === "series" && <SeriesDialog onClose={close} revision={revision} refresh={update} />}
    {dialog?.type === "reminder" && <ReminderForm plan={dialog.plan} onClose={close} onSaved={saved} />}
  </div>;
}

function DetailLoader({ id, onClose, onEdit, onPayment, onReminder, onSaved, onTask }) {
  const result = useOfficeData(planPath(id), {}, 0);
  return result.data ? <PlanDetail plan={result.data} onClose={onClose} onSaved={onSaved} onTask={onTask}
    onEdit={() => onEdit(result.data)} onPayment={() => onPayment(result.data)} onReminder={() => onReminder(result.data)} />
    : <OfficeDialog title="Planung" onClose={onClose}><Results result={result}>{() => null}</Results></OfficeDialog>;
}
