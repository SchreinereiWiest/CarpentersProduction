import { useRef, useState } from "react";
import { WorkspaceDialog } from "../../../../../shared/components/ui/WorkspaceDialog.jsx";
import {
  isMeasurementPrintView,
  MEASUREMENT_PRINT_LAYOUTS,
  MEASUREMENT_PRINT_OUTPUTS
} from "@EngineBrowser/measurement-pdf/measurementSheetLayout.js";
import MeasurementSheetEditor from "./MeasurementSheetEditor.jsx";

const inputClass = "mt-1 w-full rounded-md border border-slate-600 bg-slate-950 px-2.5 py-2 text-sm disabled:opacity-50";

export default function MeasurementPrintDialog({
  views, objects, activeViewId, projectName, printSettings, layoutMode, onLayoutModeChange,
  output, onOutputChange, readOnly, printing, onPrepare, onChange, onPrint, onClose
}) {
  const [editing, setEditing] = useState(false);
  const [assets, setAssets] = useState(null);
  const pendingAssets = useRef(null);
  const [assetError, setAssetError] = useState("");
  const [error, setError] = useState("");
  const drawingViews = views.filter(isMeasurementPrintView);

  const openEditor = async () => {
    setEditing(true);
    if (assets || pendingAssets.current) return;
    setAssetError("");
    try {
      pendingAssets.current = onPrepare({ tolerateMissing: true });
      setAssets(await pendingAssets.current);
    } catch (failure) {
      setAssetError(failure.message || "Die Druckvorschau konnte nicht geladen werden.");
    } finally {
      pendingAssets.current = null;
    }
  };

  const print = async (event) => {
    event.preventDefault();
    if (printing) return;
    setError("");
    try {
      await onPrint({
        output,
        layoutMode,
        preparedAssets: assets?.warnings.length === 0 ? assets : undefined
      });
      onClose();
    } catch (failure) {
      setError(failure.response?.data?.message || failure.message || "Das Aufmaß-PDF konnte nicht erstellt werden.");
    }
  };

  return (
    <WorkspaceDialog
      title={editing ? "Aufmaß · A4-Layout" : "Aufmaß drucken"}
      busy={printing}
      size={editing ? "editor" : "compact"}
      onClose={onClose}
    >
      {editing ? (
        <MeasurementSheetEditor
          views={drawingViews}
          objects={objects}
          activeViewId={activeViewId}
          projectName={projectName}
          printSettings={printSettings}
          assets={assets}
          assetError={assetError}
          layoutMode={layoutMode}
          onLayoutModeChange={onLayoutModeChange}
          output={output}
          onChange={onChange}
          readOnly={readOnly}
          onBack={() => setEditing(false)}
        />
      ) : (
        <form className="space-y-4" onSubmit={print}>
          <label className="block text-sm">
            Ausgabe
            <select className={inputClass} value={output} onChange={event => onOutputChange(event.target.value)} disabled={printing}>
              {Object.entries(MEASUREMENT_PRINT_OUTPUTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            Layout
            <select className={inputClass} value={layoutMode} onChange={event => onLayoutModeChange(event.target.value)} disabled={printing}>
              {Object.entries(MEASUREMENT_PRINT_LAYOUTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="ui-button" onClick={openEditor} disabled={printing || !drawingViews.length}>
              {readOnly ? "A4-Vorschau" : "A4-Layout bearbeiten"}
            </button>
            <button type="submit" className="ui-button ui-button--primary" disabled={printing || !drawingViews.length}>
              {printing ? "PDF wird erstellt …" : "PDF erstellen"}
            </button>
          </div>
        </form>
      )}
    </WorkspaceDialog>
  );
}
