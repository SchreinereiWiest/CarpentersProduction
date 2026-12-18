import { useRef, useState } from "react";
import axios from "axios";

import CsvMapping from "../../../shared/csv/CsvMapping.jsx";
import { parseDelimitedText, readUtf8Csv } from "../../../shared/csv/csvImport.js";
import { customerCsvFields, inferCustomerMapping, mapCustomerCsv, mapCustomerRows } from "./customerCsvMapping.js";

const labels = {
  duplicate: "Dublette",
  invalid: "Ungültig"
};
const formatted = value => value.toLocaleString("de-DE");

function ImportReport({ title, result, complete }) {
  const problems = result.rows.filter(row => row.status === "duplicate" || row.status === "invalid");
  const counters = complete
    ? [[result.imported, "Importiert"], [result.skipped, "Übersprungen"], [result.invalid, "Ungültig"]]
    : [[result.new, "Neu"], [result.skipped, "Dubletten"], [result.invalid, "Ungültig"]];

  return (
    <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
      <h3 className="font-semibold">{title}</h3>
      <dl className="grid grid-cols-3 gap-2 text-sm" aria-live="polite">
        {counters.map(([value, name]) => (
          <div key={name} className="min-w-0 break-words rounded-lg bg-gray-900 p-2 sm:p-3">
            <dt className="text-gray-300">{name}</dt>
            <dd className="mt-1 text-lg font-semibold">{formatted(value)}</dd>
          </div>
        ))}
      </dl>
      {result.replayed && <p role="status" className="text-sm text-gray-300">Diese Zuordnung wurde bereits importiert.</p>}
      {problems.length > 0 && (
        <details open>
          <summary className="cursor-pointer rounded text-sm focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)]">
            Gründe für {formatted(problems.length)} betroffene Zeilen
          </summary>
          <ul className="mt-2 max-h-60 space-y-2 overflow-auto text-sm text-gray-300">
            {problems.map(row => (
              <li key={row.line} className="rounded-lg bg-gray-900 p-2 break-words">
                <strong>Zeile {row.line} · {labels[row.status]}</strong>
                <div>{row.reasons.join(" ")}</div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export default function CustomerCsvImporter({ onBusyChange, onImported, onClose }) {
  const [file, setFile] = useState(null);
  const [mapping, setMapping] = useState({});
  const [activity, setActivity] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const inFlight = useRef(false);

  const hasNameMapping = Boolean(mapping.companyName || mapping.firstName || mapping.lastName);
  const writing = activity === "importing";

  async function selectFile(selected) {
    if (!selected || inFlight.current) return;
    inFlight.current = true;
    setActivity("reading");
    setFile(null);
    setPreview(null);
    setResult(null);
    setError("");
    try {
      const parsed = parseDelimitedText(await readUtf8Csv(selected), { strict: true, maxRows: 1000 });
      setFile({ name: selected.name, ...parsed });
      setMapping(inferCustomerMapping(parsed.headers));
    } catch (problem) {
      setError(problem.message || "Die Kontaktliste konnte nicht gelesen werden.");
    } finally {
      inFlight.current = false;
      setActivity("");
    }
  }

  function changeMapping(field, header) {
    if (inFlight.current) return;
    setMapping(current => ({ ...current, [field]: header }));
    setPreview(null);
    setResult(null);
    setError("");
  }

  async function checkRows() {
    if (inFlight.current || !file || !hasNameMapping) return;
    inFlight.current = true;
    setActivity("checking");
    setError("");
    setPreview(null);
    setResult(null);
    const payload = mapCustomerCsv(file, mapping);
    try {
      const { data } = await axios.post("/api/customers/import/preview", payload);
      setPreview({ payload, report: data });
    } catch (problem) {
      setError(problem.response?.data?.message || "Die Kontakte konnten nicht geprüft werden.");
    } finally {
      inFlight.current = false;
      setActivity("");
    }
  }

  async function importRows() {
    if (inFlight.current || !preview?.report.new) return;
    inFlight.current = true;
    setActivity("importing");
    setError("");
    onBusyChange?.(true);
    try {
      const { data } = await axios.post("/api/customers/import", preview.payload);
      setResult(data);
      onImported?.(data);
    } catch (problem) {
      setError(problem.response?.data?.message || "Der Importstatus konnte nicht bestätigt werden. Du kannst dieselbe Prüfung erneut verwenden.");
    } finally {
      inFlight.current = false;
      setActivity("");
      onBusyChange?.(false);
    }
  }

  const mappedRows = preview
    ? preview.report.rows.flatMap(row => row.values ? [row.values] : [])
    : file ? mapCustomerRows(file.rows.slice(0, 5), mapping) : [];

  return (
    <div className="@container space-y-4">
      <fieldset disabled={Boolean(activity)} className="min-w-0 space-y-4">
        <label className="block cursor-pointer rounded-xl border border-dashed border-gray-600 bg-gray-900 p-4 focus-within:outline-2 focus-within:outline-[var(--ui-accent)] hover:border-blue-500"
          onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            void selectFile(event.dataTransfer.files[0]);
          }}>
          <span className="block font-semibold">CSV-Kontaktliste auswählen oder hierher ziehen</span>
          <span className="mt-1 block text-sm text-gray-300">UTF-8 · Komma oder Semikolon · bis zu 1.000 Kontakte</span>
          <input type="file" aria-label="CSV-Kontaktliste auswählen" accept=".csv,text/csv,text/plain" className="sr-only"
            onChange={event => {
              void selectFile(event.target.files[0]);
              event.target.value = "";
            }} />
        </label>
        {file && !result && (
          <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
            <div>
              <h3 className="font-semibold">Spalten zuordnen</h3>
              <p className="break-words text-sm text-gray-300">
                {file.name} · {formatted(file.rows.length)} Datenzeilen · {formatted(file.headers.length)} Spalten
              </p>
            </div>
            <p className="text-sm text-gray-300">Für eine Postadresse genügen Straße, PLZ und Ort. Die Spalte „Als Postadresse verwenden“ kann diese Auswahl mit Ja oder Nein steuern. Newsletter-Einwilligungen werden beim CSV-Import ausgelassen.</p>
            <CsvMapping fields={customerCsvFields} headers={file.headers} mapping={mapping} previewRows={mappedRows}
              mappedPreview derivedFields={preview ? ["useFirstAddressAsPostal"] : []} onChange={changeMapping} />
            <p className="text-xs text-gray-400">
              {preview ? "Die Vorschau enthält die normalisierten Werte der geprüften Datenzeilen." : "Ordne mindestens Firma, Vorname oder Nachname zu."}
            </p>
            <button type="button" className={preview ? "ui-button" : "ui-button ui-button--primary"}
              disabled={!hasNameMapping} onClick={checkRows}>
              {preview ? "Vorschau erneut prüfen" : "Vorschau prüfen"}
            </button>
          </section>
        )}
      </fieldset>
      {error && <p role="alert" className="ui-alert text-sm">{error}</p>}
      {activity && <p role="status" className="text-sm text-gray-300">
        {{ reading: "CSV-Datei wird gelesen …", checking: "Kontakte werden geprüft …", importing: "Kontakte werden importiert …" }[activity]}
      </p>}
      {preview && !result && <>
        <ImportReport title="Prüfen und bestätigen" result={preview.report} />
        {preview.report.new > 0 && <p className="text-sm text-gray-300">Der Import übernimmt die neuen Kontakte und überspringt Dubletten und ungültige Zeilen.</p>}
      </>}
      {result && <ImportReport title="Importergebnis" result={result} complete />}
      {(onClose || (preview?.report.new > 0 && !result)) && (
        <div className="flex flex-wrap justify-end gap-2">
          {onClose && <button type="button" className="ui-button" onClick={onClose} disabled={writing}>
            {result ? "Fertig" : "Abbrechen"}
          </button>}
          {preview?.report.new > 0 && !result && <button type="button" className="ui-button ui-button--primary"
            disabled={Boolean(activity)} onClick={importRows}>
            {preview.report.new === 1 ? "1 neuen Kontakt importieren" : `${formatted(preview.report.new)} neue Kontakte importieren`}
          </button>}
        </div>
      )}
    </div>
  );
}
