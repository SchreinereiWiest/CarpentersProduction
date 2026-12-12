import { PageHeader } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { useEffect, useState } from 'react';
import axios from 'axios';
import { Link } from 'react-router';
import { MeasurementScanInbox } from './measurementScanInbox.jsx';
import { CarpentersGarageLibrary, ManualDocumentFolders, PaperlessInbox, PaperlessLibrary } from './paperlessDocuments.jsx';

/** Zeigt die Betriebsdokumentenablage ohne die entfernte Erfassung einzelner Geschäftsvorfälle. */
export function ManagementDocuments() {
  const [status, setStatus] = useState(null);
  const [tab, setTab] = useState('inbox');

  useEffect(() => {
    let active = true;
    axios.get('/api/paperless/status')
      .then(({ data }) => active && setStatus(data))
      .catch(() => active && setStatus({ configured: false, connected: false, folders: [], failed: true }));
    return () => { active = false; };
  }, []);

  return (
    <div className="space-y-5">
      <PageHeader title="Dokumente" />
      {status?.failed && <p role="alert" className="ui-alert text-sm">Der Paperless-Verbindungsstatus konnte nicht geladen werden.</p>}
      {status && !status?.connected && !status.failed && <div className="ui-alert ui-alert--warning text-sm">
        <h2 className="font-semibold">Paperless-ngx ist noch nicht verbunden</h2>
        <p className="mt-1">Die Carpenters-Ablage ist verfügbar. Die Paperless-Bibliothek erscheint nach der Einrichtung.</p>
        <Link to="/CompanySettings?section=advanced&tab=documents" className="ui-button mt-3">Zu den Einstellungen</Link>
      </div>}
      <nav aria-label="Dokumentbereiche" data-tour="documents-tabs" className="flex flex-wrap gap-1 border-b border-slate-700 pb-2">
        {[
          ['inbox', 'Eingang'],
          ...(status?.connected ? [['library', 'Paperless-Bibliothek']] : []),
          ['local', 'Carpenters-Dateien']
        ].map(([id, label]) => <button key={id} type="button" data-tour={`documents-tab-${id}`} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)} className="ui-nav-link rounded-md px-3 py-2 text-sm font-medium">{label}</button>)}
      </nav>
      {!status && <p role="status" className="text-sm text-gray-400">Dokumentbereiche werden geladen …</p>}
      {status && tab === 'inbox' && <PaperlessInbox connected={status?.connected} />}
      {status?.connected && tab === 'library' && <div data-tour="documents-library"><PaperlessLibrary paperlessUrl={status.baseUrl} /></div>}
      {tab === 'local' && <div data-tour="documents-local" className="space-y-8"><MeasurementScanInbox /><ManualDocumentFolders folders={status?.folders ?? []} /><CarpentersGarageLibrary /></div>}
    </div>
  );
}
