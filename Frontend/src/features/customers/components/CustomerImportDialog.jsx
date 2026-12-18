import { useState } from "react";

import { WorkspaceDialog } from "../../../shared/components/ui/WorkspaceDialog.jsx";
import CustomerCsvImporter from "./CustomerCsvImporter.jsx";

export default function CustomerImportDialog({ onClose, onImported }) {
  const [writing, setWriting] = useState(false);

  return (
    <WorkspaceDialog title="Kontakte importieren" wide busy={writing} onClose={onClose}>
      <CustomerCsvImporter onClose={onClose} onImported={onImported} onBusyChange={setWriting} />
    </WorkspaceDialog>
  );
}
