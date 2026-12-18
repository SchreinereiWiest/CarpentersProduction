import { useEffect, useRef, useState } from "react";
import axios from "axios";
import DocumentUploadDialog from "../../../shared/components/DocumentUploadDialog.jsx";
import { EmptyState } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { getS3FileUrl } from "../../../shared/cache/project-asset-cache.js";
import { formatGermanDate } from "../../../shared/utils/date.js";
import { customerDisplayName } from "../crm/customerCrmUtils.js";

const maxBytes = 50 * 1024 * 1024;
const previewTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "image/bmp", "image/avif", "image/svg+xml"]);
const statusLabels = {
  submitting: "Datei wird an Paperless übergeben …",
  submission_unknown: "Eingang in Paperless unbestätigt",
  processing: "Paperless verarbeitet die Datei …",
  assignment_pending: "Upload erfolgt, Kundenzuordnung ausstehend",
  failed: "Upload fehlgeschlagen"
};

export default function CustomerDocuments({ customer, canUsePaperless, onRefresh, openDocument, openFile }) {
  const [dialog, setDialog] = useState(null);
  const [availability, setAvailability] = useState({ customerId: null, reason: "" });
  const [uploads, setUploads] = useState([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [retrying, setRetrying] = useState(null);
  const retryPending = useRef(false);
  const uploadVersion = useRef(0);
  const seenDocuments = useRef(new Set(customer.paperlessDocuments?.map(document => document.id)));
  const customerId = customer.id;
  const uploadsUrl = `/api/paperless/customer-uploads/${customerId}`;
  const paperlessUnavailable = !canUsePaperless
    ? "Paperless benötigt das Modul Unternehmensführung und eine berechtigte Rolle."
    : availability.customerId === customerId ? availability.reason : "Paperless-Verbindung wird geprüft …";

  useEffect(() => {
    if (!canUsePaperless) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    function checkAvailability() {
      axios.get("/api/paperless/customer-uploads/availability", { signal }).then(() => {
        if (!signal.aborted) setAvailability({ customerId, reason: "" });
      }).catch(problem => {
        if (!signal.aborted) setAvailability({ customerId, reason: problem.response?.data?.message || "Paperless ist derzeit nicht erreichbar." });
      });
    }
    const online = () => checkAvailability();
    const availabilityTimer = window.setInterval(checkAvailability, 60_000);
    window.addEventListener("online", online);
    checkAvailability();

    async function poll() {
      const version = uploadVersion.current;
      let delay = 15_000;
      try {
        const { data } = await axios.get(uploadsUrl, { signal });
        if (signal.aborted) return;
        if (version !== uploadVersion.current) {
          delay = 4_000;
          return;
        }
        const results = data.uploads ?? [];
        setUploads(results);
        setStatusError("");
        if (results.some(upload => ["submitting", "processing", "assignment_pending"].includes(upload.status))) delay = 4_000;
        const newlyLinked = results.filter(upload => upload.documentId && !seenDocuments.current.has(upload.documentId));
        if (newlyLinked.length) {
          await onRefresh();
          if (!signal.aborted) {
            for (const upload of newlyLinked) seenDocuments.current.add(upload.documentId);
            setMessage("Paperless-Dokument dem Kunden zugeordnet.");
          }
        }
      } catch {
        if (!signal.aborted) setStatusError("Der Paperless-Uploadstatus konnte nicht aktualisiert werden. Die Abfrage wird wiederholt.");
      } finally {
        if (!signal.aborted) timer = window.setTimeout(poll, delay);
      }
    }
    void poll();

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearInterval(availabilityTimer);
      window.removeEventListener("online", online);
    };
  }, [canUsePaperless, customerId, onRefresh, uploadsUrl]);

  const recordUpload = upload => {
    uploadVersion.current += 1;
    setUploads(current => [upload, ...current.filter(item => item.id !== upload.id)]);
  };

  async function uploadFile({ target, file, displayName, projectId, requestId, onUploadProgress }) {
    const body = new FormData();
    if (target === "carpenters") {
      body.append("entity", "customer");
      body.append("entityId", customerId);
      body.append("requestId", requestId);
      body.append("fileName", displayName || file.name);
      body.append("originalName", file.name);
      body.append("file", file, file.name);
      return (await axios.post("/api/files/upload", body, { params: { entity: "customer" }, onUploadProgress })).data.fileEntry;
    }
    body.append("document", file, file.name);
    body.append("requestId", requestId);
    if (projectId) body.append("projectId", projectId);
    if (displayName) body.append("title", displayName);
    return (await axios.post("/api/paperless/upload", body, { params: { customerId }, onUploadProgress })).data.upload;
  }

  async function refreshDocuments() {
    try {
      await onRefresh();
    } catch {
      setError("Die Datei wurde gespeichert. Die Kundenliste konnte nicht aktualisiert werden.");
    }
  }

  async function uploadFinished(result, target) {
    setError("");
    if (target === "carpenters") {
      setMessage("Datei in Carpenters gespeichert.");
      await refreshDocuments();
      if (previewTypes.has(result?.mimeType)) void openFile(result);
      return;
    }
    recordUpload(result);
    setMessage(result.status === "linked" ? "Paperless-Dokument dem Kunden zugeordnet." : "");
    if (result.status === "linked") {
      await refreshDocuments();
      openDocument({ id: result.documentId, title: result.fileName });
    }
  }

  async function retryAssignment(upload) {
    if (retryPending.current) return;
    retryPending.current = true;
    setRetrying(upload.id);
    setError("");
    try {
      const { data } = await axios.post(`${uploadsUrl}/${upload.id}/retry`);
      await uploadFinished(data.upload, "paperless");
    } catch (problem) {
      setError(problem.response?.data?.message || "Die Kundenzuordnung konnte nicht erneut versucht werden.");
    } finally {
      retryPending.current = false;
      setRetrying(null);
    }
  }

  async function downloadFile(file) {
    setError("");
    try {
      const link = document.createElement("a");
      link.href = await getS3FileUrl(file);
      link.download = file.fileName || file.originalName || "Datei";
      link.click();
    } catch {
      setError("Die Kundendatei konnte nicht heruntergeladen werden.");
    }
  }

  const targets = [
    { id: "carpenters", label: "Carpenters", description: "Direkt als Kundendatei in Garage/S3 speichern.", maxBytes },
    {
      id: "paperless", label: "Paperless", description: "In Paperless importieren und dem Kunden zuordnen.",
      disabled: paperlessUnavailable, maxBytes, mimeTypes: ["application/pdf", "image/jpeg"], acceptsProject: true
    }
  ];

  return (
    <>
      {message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
      {error && <p role="alert" className="ui-alert text-sm">{error}</p>}
      <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4" aria-label="Kundendateien">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Kundendateien</h2>
          <button type="button" className="ui-button" onClick={() => setDialog("carpenters")}>Datei hochladen</button>
        </div>
        {!customer.files?.length && <EmptyState>Keine direkten Kundendateien.</EmptyState>}
        {customer.files?.map(file => {
          const name = file.fileName || file.originalName;
          return (
            <div key={file.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-900 p-3">
              <div className="min-w-0 break-words text-sm">
                <p>{name}</p>
                <p className="text-xs text-gray-400">{file.category || file.mimeType || "Datei"} · {formatGermanDate(file.uploadedAt)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {previewTypes.has(file.mimeType) && <button type="button" className="ui-button" onClick={() => openFile(file)} aria-label={`${name} öffnen`}>Öffnen</button>}
                <button type="button" className="ui-button" onClick={() => downloadFile(file)} aria-label={`${name} herunterladen`}>Herunterladen</button>
              </div>
            </div>
          );
        })}
      </section>
      <section className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4" aria-label="Paperless">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Paperless</h2>
          <button type="button" className="ui-button" disabled={Boolean(paperlessUnavailable)}
            onClick={() => setDialog("paperless")}>Datei hochladen</button>
        </div>
        {paperlessUnavailable && <p className="text-sm text-gray-400">{paperlessUnavailable}</p>}
        {statusError && <p role="status" className="text-sm text-gray-400">{statusError}</p>}
        {uploads.filter(upload => upload.status !== "linked").map(upload => (
          <div key={upload.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-900 p-3">
            <div role="status" className="min-w-0 break-words text-sm">
              <p>{upload.fileName}</p>
              <p className="text-gray-300">{statusLabels[upload.status]}</p>
              {upload.error && <p className="text-gray-400">{upload.error}</p>}
            </div>
            {upload.status === "assignment_pending" && upload.error && (
              <button type="button" className="ui-button" disabled={Boolean(retrying)} onClick={() => retryAssignment(upload)}>
                {retrying === upload.id ? "Wird zugeordnet …" : "Zuordnung erneut versuchen"}
              </button>
            )}
          </div>
        ))}
        {!customer.paperlessDocuments?.length && <EmptyState>Keine zugeordneten Paperless-Dokumente.</EmptyState>}
        {customer.paperlessDocuments?.map(document => (
          <button key={document.id} type="button" onClick={() => openDocument(document)} className="flex w-full items-center gap-3 rounded-lg bg-gray-900 p-2 text-left hover:bg-gray-700">
            <img src={`/api/paperless/documents/${document.id}/thumbnail?v=2`} alt="" loading="lazy" className="h-14 w-11 shrink-0 rounded object-contain" />
            <span className="min-w-0 break-words text-sm">
              <span className="ui-link block">{document.title}</span>
              <span className="block text-xs text-gray-400">{document.documentType || document.originalFileName || "Dokument"}{document.project ? ` · ${document.project.title}` : ""}</span>
            </span>
          </button>
        ))}
      </section>
      {dialog && (
        <DocumentUploadDialog title="Kundendatei hochladen" customerName={customerDisplayName(customer)}
          targets={targets} initialTarget={dialog} projects={customer.projects} onClose={() => setDialog(null)}
          onUpload={uploadFile} onUploaded={uploadFinished} />
      )}
    </>
  );
}
