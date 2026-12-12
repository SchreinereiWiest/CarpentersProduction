import { useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { useEditorHistory } from "../../../shared/workspace/editor-history.js";
import { useEffect, useId, useRef, useState } from "react";
import { useOfficeSave } from "./useOfficeSave.js";
import { Link } from "react-router";
import axios from "axios";
import { dateInBerlin } from "@Engine/management/utils/dates.mjs";
import { loadAssignmentOptions } from "../../assignments/workAssignmentApi.js";
import {
  btn, card, customerLabel, euro, field, germanDate, officeApi, primary, problem, statuses
} from "./officeApi.js";

export function OfficeDialog({ title, children, onClose, busy = false }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => {
      if (dialog.close) dialog.close();
      else dialog.open = false;
    };
  }, []);
  return <dialog ref={ref} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }} className="m-auto max-h-[90dvh] w-[min(94vw,42rem)] overflow-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 backdrop:bg-black/65">
    <header className="mb-4 flex items-center justify-between gap-3">
      <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
      <button type="button" className={btn} onClick={onClose} disabled={busy} aria-label="Schließen">✕</button>
    </header>
    {children}
  </dialog>;
}

export function SourceLink({ href, children }) {
  const className = "text-sm text-sky-300 hover:underline";
  return href.startsWith("/api/") ? <a href={href} target="_blank" rel="noreferrer" className={className}>{children}</a>
    : <Link to={href} className={className}>{children}</Link>;
}

export function Field({ label, children }) {
  return <label className="block space-y-1 text-sm"><span>{label}</span>{children}</label>;
}

const inputAmount = { inputMode: "decimal", pattern: "[0-9]+([.,][0-9]{1,2})?" };
const isoToday = () => dateInBerlin(new Date());
const splitDate = value => value?.slice(0, 10) || "";
const makeId = () => crypto.randomUUID();

export function PlanForm({ mode, initial, review, onClose, onSaved }) {
  const [id] = useState(makeId);
  const editor = useEditorHistory(() => ({ kind: "expense", repeatMonths: "1", ...initial }));
  const value = editor.history.present;
  const [options, setOptions] = useState({});
  const [people, setPeople] = useState([]);
  const [optionsError, setOptionsError] = useState("");
  const { busy, error, save } = useOfficeSave(onSaved);
  const series = mode === "series";
  const formRef = useEditorForm({ editor, busy, enabled: !series });
  const set = (key, entry) => editor.commit(current => ({ ...current, [key]: entry }));
  const input = (key, props) => <input className={field} {...props} value={value[key] ?? ""} onChange={event => set(key, event.target.value)} />;
  useEffect(() => {
    const controller = new AbortController();
    axios.get("/api/paperless/assignment-options", { signal: controller.signal }).then(({ data }) => setOptions(data))
      .catch(error => { if (!controller.signal.aborted) setOptionsError(problem(error)); });
    if (series) loadAssignmentOptions(controller.signal).then(result => setPeople(result.assignees))
      .catch(error => { if (!controller.signal.aborted) setOptionsError(problem(error)); });
    return () => controller.abort();
  }, [series]);
  const source = review || (mode === "create" ? initial : null);
  const commercial = source?.source === "commercial";
  const fixedAmount = commercial && !source.requiresNetOfAdvances;
  return <OfficeDialog title={series ? "Wiederholung anlegen" : mode === "edit" ? "Planung bearbeiten" : value.kind === "income" ? "Einnahme planen" : "Ausgabe planen"} busy={busy} onClose={onClose}>
    <form ref={formRef} {...editor.captureProps} className="space-y-4" onSubmit={event => {
      event.preventDefault();
      const path = series ? "/series" : mode === "edit" ? `/plans/${encodeURIComponent(initial.id)}` : "/plans";
      void save(mode === "edit" ? "patch" : "post", path, { ...value, id, snapshot: source?.snapshot, reviewSource: Boolean(review) });
    }}>
      {source?.href && <SourceLink href={source.href}>Quellbeleg öffnen</SourceLink>}
      {series && <Field label="Zahlungsart"><select className={field} value={value.kind} onChange={event => set("kind", event.target.value)}><option value="expense">Ausgabe</option><option value="income">Einnahme</option></select></Field>}
      <Field label="Beschreibung">{input("title", { required: true, maxLength: 600 })}</Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={commercial && source.requiresNetOfAdvances ? "Zahlbarer Bruttorest nach Abschlägen" : "Zahlbetrag in EUR"}>{input("amount", { ...inputAmount, required: true, readOnly: fixedAmount })}</Field>
        <Field label="Geschäftspartner">{input("counterparty", { maxLength: 300 })}</Field>
        <Field label={series ? "Erster Termin" : "Fällig am"}>{input("dueDate", { type: "date", required: true })}</Field>
        {series ? <Field label="Letzter Termin spätestens am">{input("repeatUntil", { type: "date", min: value.dueDate })}</Field>
          : <><Field label="Abweichender erwarteter Zahlungstag">{input("expectedDate", { type: "date" })}</Field>
            <Field label="Belegdatum">{input("date", { type: "date" })}</Field></>}
        <Field label="Projekt"><select className={field} value={value.projectId || ""} onChange={event => set("projectId", event.target.value)}>
          <option value="">Ohne Projekt</option>
          {value.projectId && !options.projects?.some(project => project.id === value.projectId) && <option value={value.projectId}>Verknüpftes Projekt</option>}
          {options.projects?.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
        </select></Field>
        <Field label="Kunde"><select className={field} value={value.customerId || ""} onChange={event => set("customerId", event.target.value)}>
          <option value="">Ohne Kunde</option>
          {value.customerId && !options.customers?.some(customer => customer.id === value.customerId) && <option value={value.customerId}>Verknüpfter Kunde</option>}
          {options.customers?.map(customer => <option key={customer.id} value={customer.id}>{customerLabel(customer)}</option>)}
        </select></Field>
        <Field label="Kostenart">{input("costTypeId", { maxLength: 120 })}</Field>
        <Field label="Kostenstelle">{input("centerId", { maxLength: 120 })}</Field>
      </div>
      {commercial && source.requiresNetOfAdvances && <label className="flex items-start gap-2 text-sm"><input type="checkbox" required checked={Boolean(value.confirmAdvances)} onChange={event => set("confirmAdvances", event.target.checked)} />Ich habe die Abschlagsrechnungen geprüft und den tatsächlich noch zahlbaren Betrag eingetragen.</label>}
      {series && <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Intervall"><select className={field} value={value.repeatMonths} onChange={event => set("repeatMonths", event.target.value)}><option value="1">Monatlich</option><option value="3">Quartalsweise</option><option value="12">Jährlich</option></select></Field>
        <Field label="Bearbeiter für Fälligkeitsaufträge"><select className={field} value={value.reminderAssigneeId || ""} onChange={event => set("reminderAssigneeId", event.target.value)}><option value="">Ohne Vorlage für Aufträge</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field>
      </div>}
      <Field label="Notiz"><textarea className={field} rows={2} maxLength={4000} value={value.note || ""} onChange={event => set("note", event.target.value)} /></Field>
      {(error || optionsError) && <p role="alert" className="text-rose-300">{error || optionsError}</p>}
      <button type="submit" data-editor-save className={primary} disabled={busy}>{series ? "Wiederholung speichern" : "Planung speichern"}</button>
    </form>
  </OfficeDialog>;
}

export function PlanDetail({ plan, onClose, onEdit, onPayment, onReminder, onSaved, onTask }) {
  const [history, setHistory] = useState(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const { error, busy, save } = useOfficeSave(onSaved);
  const [changing, setChanging] = useState(false);
  const path = `/plans/${encodeURIComponent(plan.id)}`;
  const hasRest = Number(plan.remaining) > 0;
  async function loadHistory() {
    setHistoryBusy(true);
    setHistoryError("");
    try {
      const result = await officeApi("get", `${path}/history`, { params: { offset: history?.rows.length || 0 } });
      setHistory({ ...result, rows: [...(history?.rows || []), ...result.rows] });
    } catch (error) {
      setHistoryError(problem(error));
    } finally {
      setHistoryBusy(false);
    }
  }
  return <OfficeDialog title={plan.title} onClose={onClose} busy={busy}>
    <div className="space-y-4 text-sm">
      {plan.sourceIssue && hasRest && <p className="rounded-lg bg-amber-950/60 p-3 text-amber-200">{plan.sourceIssue} Der Restbetrag ist bis zur Klärung ausgesetzt.</p>}
      <dl className={`${card} grid grid-cols-2 gap-3 p-3`}>
        <div><dt className="text-slate-400">Planung</dt><dd>{statuses[plan.status]}</dd></div>
        <div><dt className="text-slate-400">Fälligkeit / erwartet</dt><dd>{germanDate(plan.dueDate)}{plan.expectedDate && ` / ${germanDate(plan.expectedDate)}`}</dd></div>
        <div><dt className="text-slate-400">Planbetrag</dt><dd>{euro(plan.amount)}</dd></div>
        <div><dt className="text-slate-400">Offener Rest</dt><dd>{euro(plan.remaining)}</dd></div>
        <div><dt className="text-slate-400">Ist-Zahlung erfasst</dt><dd>{plan.payments.length ? euro(plan.paid) : "Keine erfasst"}</dd></div>
        <div><dt className="text-slate-400">Buchhalterisch verbucht</dt><dd>Unbekannt</dd></div>
      </dl>
      <p className="text-slate-300">{[plan.counterparty, plan.centerId, plan.costTypeId, plan.note].filter(Boolean).join(" · ")}</p>
      <div className="flex flex-wrap gap-3 text-sky-300">
        {plan.sourceHref && <SourceLink href={plan.sourceHref}>Beleg öffnen</SourceLink>}
        {plan.projectId && <Link to={`/Projects/${plan.projectId}`}>Projekt öffnen</Link>}
        {plan.commissionId && <Link to={`/Kommissionen/${plan.commissionId}`}>Kommission öffnen</Link>}
        {plan.assignmentId && <button type="button" className="underline" onClick={() => onTask(plan.assignmentId)}>Auftrag öffnen</button>}
      </div>
      {!!plan.payments.length && <ul className="divide-y divide-slate-700">{plan.payments.map(payment => <li key={payment.id} className="py-2">
        {germanDate(payment.date)} · {euro(payment.amount)} · Manuell bestätigt{payment.note ? ` · ${payment.note}` : ""}
      </li>)}</ul>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={onEdit}>Planung bearbeiten</button>
        {hasRest && <button type="button" className={primary} onClick={onPayment}>Ist-Zahlung erfassen</button>}
        {!plan.hasReminder && !plan.cancelled && hasRest && <button type="button" className={btn} onClick={onReminder}>Fälligkeitsauftrag erstellen</button>}
        {(plan.cancelled || hasRest) && <button type="button" className={btn} onClick={() => setChanging(true)}>{plan.cancelled ? "Wieder aktivieren" : plan.occurrenceDate ? "Termin aussetzen" : "Planung stornieren"}</button>}
      </div>
      {changing && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-800 p-3">
        <span>{plan.cancelled ? "Planung wieder aktivieren?" : "Offenen Planbetrag aus der Vorschau nehmen?"}</span>
        <button type="button" disabled={busy} className={primary} onClick={() => save("patch", path, { version: plan.version, action: "cancel", cancelled: !plan.cancelled })}>Bestätigen</button>
        <button type="button" disabled={busy} className={btn} onClick={() => setChanging(false)}>Abbrechen</button>
      </div>}
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      <section className="space-y-2 border-t border-slate-700 pt-3">
        {history?.rows.map(item => <article key={item.id} className={`${card} p-3`}>
          <p className="font-medium">{({
            created: "Planung angelegt", updated: "Planung geändert", cancellation: "Planungsstatus geändert",
            document_linked: "Beleg verknüpft", payment_confirmed: "Zahlung bestätigt", reminder_created: "Auftrag erstellt"
          })[item.action.split(".").at(-1)]}</p>
          <p className="text-slate-400">{germanDate(item.createdAt)} · {item.actorUser?.login || "Ehemaliger Mitarbeiter"}</p>
          {item.metadata?.amount && <p>{euro(item.metadata.amount)} · {germanDate(item.metadata.date || item.metadata.dueDate)}</p>}
          {item.metadata?.after && <p>{euro(item.metadata.before.amount)} → {euro(item.metadata.after.amount)} · Fällig {germanDate(item.metadata.before.dueDate)} → {germanDate(item.metadata.after.dueDate)}{item.metadata.after.expectedDate && ` · Erwartet ${germanDate(item.metadata.after.expectedDate)}`}</p>}
        </article>)}
        {history && !history.rows.length && <p className="text-slate-400">Für diesen Termin gibt es noch keine Änderungen.</p>}
        {historyError && <p role="alert" className="text-rose-300">{historyError}</p>}
        {(!history || history.hasMore) && <button type="button" className={btn} disabled={historyBusy} onClick={loadHistory}>{history ? "Mehr Verlauf laden" : "Änderungsverlauf anzeigen"}</button>}
      </section>
    </div>
  </OfficeDialog>;
}

export function ConfirmMoneyForm({ plan, balance, onClose, onSaved }) {
  const [id] = useState(makeId);
  const [value, setValue] = useState(() => ({ amount: plan?.remaining ?? balance?.amount ?? "", date: splitDate(balance?.date) || isoToday(), note: balance?.note || "", confirmed: false }));
  const set = (key, entry) => setValue(current => ({ ...current, [key]: entry }));
  const { busy, error, save } = useOfficeSave(onSaved);
  return <OfficeDialog title={plan ? "Ist-Zahlung erfassen" : "Manuellen Startbestand erfassen"} onClose={onClose} busy={busy}>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      void save(plan ? "post" : "put", plan ? `/plans/${encodeURIComponent(plan.id)}/payments` : "/opening-balance",
        { ...value, id, version: plan?.version ?? balance?.version ?? null });
    }}>
      <Field label={plan ? "Tatsächlicher Zahlbetrag in EUR" : "Tagesendbestand in EUR"}><input className={field} {...inputAmount} pattern={plan ? inputAmount.pattern : "-?[0-9]+([.,][0-9]{1,2})?"} required value={value.amount} onChange={e => set("amount", e.target.value)} /></Field>
      <Field label={plan ? "Zahlungstag" : "Stichtag"}><input type="date" className={field} max={isoToday()} required value={value.date} onChange={e => set("date", e.target.value)} /></Field>
      <Field label={plan ? "Zahlungsnotiz" : "Quelle des Bestands"}><input className={field} required={!plan} value={value.note} maxLength={plan ? 4000 : 300} onChange={e => set("note", e.target.value)} /></Field>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" required checked={value.confirmed} onChange={e => set("confirmed", e.target.checked)} />{plan ? "Ich bestätige, dass diese Zahlung tatsächlich erfolgt ist." : "Ich bestätige den manuell ermittelten Bestand am Ende dieses Kalendertags."}</label>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      <button className={primary} disabled={busy}>Bestätigen und speichern</button>
    </form>
  </OfficeDialog>;
}

export function ReminderForm({ plan, onClose, onSaved }) {
  const [people, setPeople] = useState([]);
  const [assigneeId, setAssigneeId] = useState("");
  const [optionsError, setOptionsError] = useState("");
  const { busy, error, save } = useOfficeSave(onSaved);
  useEffect(() => {
    const controller = new AbortController();
    loadAssignmentOptions(controller.signal).then(data => setPeople(data.assignees))
      .catch(error => { if (!controller.signal.aborted) setOptionsError(problem(error)); });
    return () => controller.abort();
  }, []);
  return <OfficeDialog title="Fälligkeitsauftrag erstellen" onClose={onClose} busy={busy}>
    <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      void save("post", `/plans/${encodeURIComponent(plan.id)}/reminder`, { assigneeId });
    }}>
      <Field label="Bearbeiter"><select required={!plan.occurrenceDate} className={field} value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
        <option value="">{plan.occurrenceDate ? "Bearbeiter aus der Wiederholung" : "Bitte auswählen"}</option>
        {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select></Field>
      <p className="text-sm text-slate-400">Der Auftrag enthält den Termin und ggf. das Projekt.</p>
      {(error || optionsError) && <p role="alert" className="text-rose-300">{error || optionsError}</p>}
      <button className={primary} disabled={busy}>Auftrag erstellen</button>
    </form>
  </OfficeDialog>;
}
