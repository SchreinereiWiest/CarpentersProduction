import { useEffect, useRef, useState } from "react";
import { jsPDF } from "jspdf";
import { DOCUMENT_CHAPTERS } from "@EngineBrowser/project-pdf/documentPages.js";
import { getDocumentWarnings } from "@EngineBrowser/project-pdf/documentValidation.js";
import { EXPOSE_PROFILES } from "@EngineBrowser/project-pdf/exposeProfiles.js";

export default function DocumentPrintDialog({ manifest, photos, project, branding, onOptions, onClose, onOpenWarning, onPrint }) {
  const dialogRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = dialogRef.current;
    if (typeof dialog?.showModal === "function") dialog.showModal();
    else dialog?.setAttribute("open", "");
    return () => { if (typeof dialog?.close === "function") dialog.close(); };
  }, []);
  const { expose, printPages } = manifest;
  const { profileId, printColor = "color", printQuality = "standard" } = expose;
  const chapters = [...new Set(printPages.map(page => page.chapter))];
  const metrics = new jsPDF({ unit: "mm", format: "a4" });
  const warnings = getDocumentWarnings(manifest, {
    images: photos, project, branding,
    setFont: (size, style) => { metrics.setFontSize(size); metrics.setFont("helvetica", style); },
    splitText: (text, width) => metrics.splitTextToSize(text, width)
  });
  const orientation = new Set(printPages.map(page => page.width > page.height ? "Querformat" : "Hochformat"));
  const print = async () => {
    setBusy(true);
    setError("");
    try {
      const output = await onPrint?.(manifest);
      if (output?.warnings?.length) setResult(output);
      else onClose();
    } catch (failure) {
      setError(failure.message || "Die PDF konnte nicht erstellt werden.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="document-print-title" onCancel={event => {
      event.preventDefault();
      if (!busy) onClose();
    }} className="m-auto w-[min(94vw,42rem)] max-h-[85vh] overflow-auto rounded-lg border border-[#344651] bg-[#172029] p-5 text-[#e2edf4] backdrop:bg-black/70">
      <h2 id="document-print-title" className="text-lg font-semibold">Druckvorschau</h2>
      <p className="mt-1 text-sm text-[#b3c5d0]">{EXPOSE_PROFILES[profileId] ?? EXPOSE_PROFILES.default} · {printPages.length} Druckseiten
        {orientation.size > 0 && ` · A4 ${[...orientation].join(" und ")}`}</p>
      {printPages.some(page => page.templateId === "full-bleed") && <p className="mt-2 text-xs text-[#b3c5d0]">Vollbild reicht bis zum PDF-Seitenrand. Randloser Druck hängt vom Drucker ab.</p>}
      <div className="mt-4 flex gap-3 text-xs">
        <label>Farbmodus
          <select className="ml-1 rounded bg-[#0f1820] p-1" value={printColor} disabled={!onOptions || busy}
            onChange={event => onOptions({ printColor: event.target.value })}>
            <option value="color">Farbe</option><option value="mono">Schwarz-Weiß</option>
          </select>
        </label>
        <label>Bildqualität
          <select className="ml-1 rounded bg-[#0f1820] p-1" value={printQuality} disabled={!onOptions || busy}
            onChange={event => onOptions({ printQuality: event.target.value })}>
            <option value="standard">Standard</option><option value="high">Druck · bis 300 dpi</option>
          </select>
        </label>
      </div>
      {chapters.length > 0 && <nav aria-label="Kapitel im Druck" className="mt-4 flex flex-wrap gap-2 text-xs">
        {chapters.map(id => <button key={id} type="button" className="rounded border border-[#344651] px-2 py-1"
          onClick={() => dialogRef.current.querySelector(`[data-chapter="${id}"]`)?.scrollIntoView?.({ block: "nearest" })}>
          {DOCUMENT_CHAPTERS[id]}
        </button>)}
      </nav>}
      <ol aria-label="Druckreihenfolge" className="mt-3 max-h-52 divide-y divide-[#2a3741] overflow-auto rounded border border-[#344651] text-xs">
        {printPages.map(page => <li key={page.id} data-chapter={page.chapter} className="flex items-center gap-2 px-3 py-1.5">
          <span className="tabular-nums text-[#9badb9]">{page.pageNumber}.</span> {page.label}
          <span className="ml-auto text-[#9badb9]">{page.width > page.height ? "Quer" : "Hoch"}</span>
        </li>)}
      </ol>
      {warnings.length > 0 && <section className="mt-3 rounded border border-[#795f3d] bg-[#2b241d] p-3 text-xs text-[#f0d7b3]">
        <h3 className="font-semibold">Warnungen ({warnings.length})</h3>
        <ul className="mt-1 max-h-40 space-y-1 overflow-auto">
          {warnings.map((warning, index) => <li key={index}><button type="button" disabled={busy} className="text-left underline"
            onClick={() => onOpenWarning(warning)}>
            Seite {printPages.find(page => page.id === warning.pageId)?.pageNumber} · {warning.message}
          </button></li>)}
        </ul>
      </section>}
      {error && <p role="alert" className="mt-3 text-sm text-[#f2aaa5]">{error}</p>}
      {result && <div role="status" className="mt-3 rounded border border-[#795f3d] p-3 text-xs text-[#f0d7b3]">
        <p>Die PDF wurde mit Hinweisen erstellt.</p>
        <ul className="mt-1 list-disc pl-4">{result.warnings.map((message, index) => <li key={index}>{message}</li>)}</ul>
      </div>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className="rounded border border-[#344651] px-3 py-2 text-xs">Schließen</button>
        <button type="button" onClick={print} disabled={busy || !printPages.length}
          className="rounded bg-[#285573] px-3 py-2 text-xs font-semibold disabled:opacity-40">{busy ? "PDF wird erstellt …" : "PDF erstellen"}</button>
      </div>
    </dialog>
  );
}
