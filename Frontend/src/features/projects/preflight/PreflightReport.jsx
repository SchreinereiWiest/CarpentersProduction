import { exceptionFromFinding, findingExceptionKey } from "@Engine/contracts/project/preflight-exceptions.js";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { useState } from "react";
import { Link } from "react-router";
import { exceptionObjectLabel, findingReference as refText, formatDate, formatFindingValue as display, materialRoles,
  panelClass, partListFindingUrl, secondaryClass, severityLabels } from "./preflight-ui.js";
import PreflightFindingConfirmation from "./PreflightFindingConfirmation.jsx";

const severityStyle = { error: "text-red-300", warning: "text-amber-300", exception: "text-violet-300", information: "text-blue-200", notCheckable: "text-orange-300", passed: "text-green-300" };
const materialName = (materials, id) => {
  const name = materials.find(material => material.id === id)?.name;
  return name ? `${name} [${id}]` : id;
};
const exceptionTitle = item => item.finding
  ? `Befund ${item.finding.ruleId} · ${exceptionObjectLabel[item.scope]} ${item.id}`
  : `Ausnahme ${exceptionObjectLabel[item.scope]} ${item.id}`;
const severityDescription = finding => finding.severity === "exception"
  ? `Erkannte Ausnahme · ursprünglich ${finding.originalSeverity === "warning" ? "Warnung" : "Fehler"}`
  : severityLabels[finding.severity];


export function FindingSummary({ summary }) {
  return <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
    {Object.entries(severityLabels).map(([key, label]) => <div key={key} className="flex items-center gap-1.5">
      <dt className="text-gray-300">{label}</dt><dd className={`font-semibold tabular-nums ${severityStyle[key]}`}>{summary[key] ?? 0}</dd>
    </div>)}
  </dl>;
}

function downloadReport(report, materials) {
  const pdf = new jsPDF({ orientation: "landscape" });
  pdf.setFontSize(18);
  pdf.text("Fertigungsprüfung", 14, 16);
  pdf.setFontSize(10);
  pdf.text(`${report.projectSnapshot.title} | ${formatDate(report.createdAt)} | Prüfengine ${report.engineVersion}`, 14, 24);
  pdf.text(`Revision ${report.revision}`, 14, 30);
  autoTable(pdf, {
    startY: 34,
    head: [["Soll-Profil", "Wert"]],
    body: [
      ["Zwischenfuge / Toleranz", `${report.profile.innerGap} mm / ${report.profile.tolerance} mm`],
      ...(report.profile.jointGap != null ? [["Gesamtfuge am Korpusstoß", `${report.profile.jointGap} mm`]] : []),
      ["Außenfugen (L/R/O/U)", ["left", "right", "top", "bottom"].map(side => report.profile.outerGaps[side]).join(" / ") + " mm"],
      ...Object.entries(report.profile.materials).map(([role, setting]) => [
        materialRoles[role],
        [materialName(materials, setting.materialId), setting.thickness && `${setting.thickness} mm`,
          ...Object.entries(setting.edges ?? {}).map(([side, id]) => `${side}: ${id ? materialName(materials, id) : "ohne Kante"}`)].filter(Boolean).join(" · ")
      ]),
      ["Deaktivierte Prüfungen", report.profile.disabled.map(rule => ({
        frontGaps: "Fugen", workspace: "Gemeinsame Ansicht", edges: "Kanten"
      })[rule]).join(", ") || "–"],
      ...report.profile.exceptions.map(item => {
        const { scope, id, reason, finding, ...settings } = item;
        return [exceptionTitle({ scope, id, finding }), finding
          ? [finding.title, reason].filter(Boolean).join(" · ")
          : `${reason} · ${display(settings)}`];
      }),
      ...Object.entries(severityLabels).map(([key, label]) => [label, report.summary[key] ?? 0]),
      ["Fertigungsfreigabe", report.acknowledgedAt ? `${formatDate(report.acknowledgedAt)} · ${report.acknowledgedById} · ${report.acknowledgement ?? ""}` : "Offen"]
    ]
  });
  autoTable(pdf, {
    startY: pdf.lastAutoTable.finalY + 6,
    head: [["Regel / Schweregrad", "Objekt", "Befund", "Soll / Ist", "Hinweis"]],
    body: report.findings.map(finding => [
      `${finding.ruleId} / ${severityDescription(finding)}`, refText(finding.object),
      finding.title, `Soll: ${display(finding.expected)}\nIst: ${display(finding.actual)}${finding.tolerance != null ? `\nToleranz: ${finding.tolerance} mm` : ""}`,
      [finding.exceptionReason && `Begründung: ${finding.exceptionReason}`, finding.hint, ...finding.exceptions].filter(Boolean).join("\n")
    ]),
    styles: { fontSize: 8, overflow: "linebreak" },
    columnStyles: { 0: { cellWidth: 32 }, 1: { cellWidth: 75 }, 2: { cellWidth: 50 }, 3: { cellWidth: 56 } }
  });
  pdf.save(`pruefprotokoll-${report.id.slice(0, 8)}.pdf`);
}

export default function PreflightReport({ projectId, report, materials, onError, onDecision, released, busy }) {
  const [group, setGroup] = useState("");
  const [severity, setSeverity] = useState("");
  const [query, setQuery] = useState("");
  const [activeFinding, setActiveFinding] = useState(null);
  const groups = [...new Set(report.findings.map(finding => finding.group))];
  const visible = report.findings.map((finding, index) => ({ finding, index })).filter(({ finding }) => (!group || finding.group === group) &&
    (!severity || finding.severity === severity) && refText(finding.object).toLowerCase().includes(query.trim().toLowerCase()));
  return <section id="preflight-report" className={`${panelClass} scroll-mt-24`} aria-label="Prüfbericht">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">3. Prüfbericht</h2>
        <p className="mt-1 text-sm text-gray-300">{formatDate(report.createdAt)} · Prüfengine {report.engineVersion}</p>
        <p className="mt-1 break-all font-mono text-xs text-gray-400" title="Geprüfte Revision">{report.revision}</p>
      </div>
      <button className={secondaryClass} onClick={() => {
        try {
          downloadReport(report, materials);
        } catch {
          onError("PDF konnte nicht erstellt werden.");
        }
      }}>PDF herunterladen</button>
    </div>
    <div className="mt-4"><FindingSummary summary={report.summary} /></div>
    {report.acknowledgedAt && <p className="mt-3 text-sm text-green-200">
      Freigabe erteilt am {formatDate(report.acknowledgedAt)}{report.acknowledgement && ` · ${report.acknowledgement}`}
    </p>}
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer text-gray-200">Angewendetes Soll-Profil</summary>
      <p className="mt-2 text-gray-300">Zwischenfuge {report.profile.innerGap} mm · Toleranz {report.profile.tolerance} mm</p>
      {report.profile.jointGap != null && <p className="text-gray-300">Gesamtfuge am Korpusstoß {report.profile.jointGap} mm</p>}
      <p className="text-gray-300">Außenfugen links/rechts/oben/unten {Object.values(report.profile.outerGaps).join(" / ")} mm</p>
      <ul className="mt-1 space-y-1 text-gray-300">
        {Object.entries(report.profile.materials).filter(([, value]) => Object.keys(value).length).map(([role, value]) => <li key={role}>
          {materialRoles[role]}
          {" · "}{materialName(materials, value.materialId) ?? "Material aus Konstruktion"}
          {value.thickness && ` · ${value.thickness} mm`}
          {value.edges && ` · ${display(value.edges)}`}
        </li>)}
      </ul>
      {report.profile.exceptions.map(item => <p key={item.finding ? findingExceptionKey(item.finding) : `${item.scope}:${item.id}`}
        className="mt-2 text-amber-200">{exceptionTitle(item)}{item.reason && ` · ${item.reason}`}</p>)}
    </details>
    <div className="my-4 flex flex-wrap gap-2">
      <select className={secondaryClass} aria-label="Regelgruppe" value={group} onChange={event => setGroup(event.target.value)}>
        <option value="">Alle Regelgruppen</option>{groups.map(value => <option key={value} value={value}>{value}</option>)}
      </select>
      <select className={secondaryClass} aria-label="Schweregrad" value={severity} onChange={event => setSeverity(event.target.value)}>
        <option value="">Alle Schweregrade</option>
        {Object.entries(severityLabels).filter(([value]) => value !== "passed").map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
      <input className={secondaryClass} aria-label="Korpus oder PID suchen" placeholder="Korpus, Front oder PID" value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    <ul className="divide-y divide-gray-700">
      {visible.map(({ finding, index }) => {
        const actionable = onDecision && (finding.severity === "exception" || exceptionFromFinding(finding));
        return <li id={`preflight-finding-${index}`} key={index} className="scroll-mt-24 py-3 text-sm">
          <p className="text-xs text-gray-400"><span className={severityStyle[finding.severity]}>{severityDescription(finding)}</span> · {finding.ruleId} · {finding.group}</p>
          <h3 className="mt-1 font-semibold">{finding.title}</h3>
          <p className="break-all text-gray-400">{refText(finding.object)}</p>
          <p className="mt-1 text-gray-300">Soll {display(finding.expected)} · Ist {display(finding.actual)}{finding.tolerance != null && ` · ±${display(finding.tolerance)} mm`}</p>
          <p className="mt-1 text-gray-300">{finding.hint}</p>
          {finding.exceptionReason && <p className="mt-1 text-violet-200">Begründung · {finding.exceptionReason}</p>}
          {Boolean(finding.exceptions.length) && <p className="text-amber-200">{finding.exceptions.join(" · ")}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-3 text-blue-300">
            {actionable && <button type="button" className={secondaryClass} disabled={busy} aria-expanded={activeFinding === index}
              onClick={() => setActiveFinding(activeFinding === index ? null : index)}>
              {finding.severity === "exception" ? "Akzeptanz bearbeiten" : "Als Ausnahme übernehmen"}
            </button>}
            {finding.object.cabinetId && <Link className="hover:underline" to={`/Projects/Cabinet/${projectId}?${new URLSearchParams({
              cabinet: finding.object.cabinetId, ...(finding.object.frontId && { front: finding.object.frontId })
            })}`}>Konstruktion öffnen</Link>}
            {finding.object.pid && <Link className="hover:underline" to={partListFindingUrl(projectId, finding.object.pid)}>Bauteil in der Partlist öffnen</Link>}
          </div>
          {actionable && activeFinding === index && <div className="mt-2 max-w-md">
            <PreflightFindingConfirmation finding={finding} released={released} busy={busy} onDecision={decision => onDecision(index, decision)} />
          </div>}
        </li>;
      })}
      {!visible.length && <li className="text-sm text-gray-300">{report.findings.length ? "Keine Befunde für diesen Filter." : "Keine Abweichungen gefunden."}</li>}
    </ul>
  </section>;
}
