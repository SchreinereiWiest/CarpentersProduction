import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import axios from "axios";
import { useAuth } from "../../../app/providers/AuthContext.js";
import CustomerImportDialog from "../components/CustomerImportDialog.jsx";
import SideBar from "../../../shared/components/sideBar.jsx";
import { EmptyState, PageHeader, StatusIndicator } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { customerDisplayName, customerPersonName, customerStatusLabels } from "../crm/customerCrmUtils.js";

const fieldClass = "min-h-10 rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)]";

export default function ContactsPage() {
  const navigate = useNavigate();
  const user = useAuth()?.user;
  const canImport = user?.role === "admin" && user.features?.includes("crm");
  const [showImport, setShowImport] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [params, setParams] = useSearchParams();
  const search = params.get("search") || "";
  const type = params.get("type") || "";
  const status = params.get("status") || "";
  const page = Math.max(1, Number.parseInt(params.get("page"), 10) || 1);
  const [result, setResult] = useState(null);
  const contactLinkState = { contactsList: `/Kontakte${params.size ? `?${params}` : ""}` };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    axios.get("/api/customers/all", { params: { page, search, type, status }, signal })
      .then(({ data }) => { if (!signal.aborted) setResult({ page, search, type, status, data }); })
      .catch(() => { if (!signal.aborted) setResult({ page, search, type, status, error: true }); });
    return () => controller.abort();
  }, [page, search, type, status, refreshVersion]);

  const current = result?.page === page && result.search === search && result.type === type && result.status === status ? result : null;
  const customers = current?.data?.customers ?? [];
  const totalPages = Math.max(1, current?.data?.totalPages ?? 1);
  function update(filters) {
    const updated = { search, status, type, ...filters };
    setParams(Object.fromEntries(Object.entries(updated).filter(([, value]) => value)));
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-gray-900 text-white">
      <SideBar selected={5} />
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1500px] space-y-4 px-4 py-5 sm:px-7">
          <PageHeader title="Kontakte" actions={
            <div className="flex flex-wrap items-center gap-2">
              {canImport && <button type="button" className="ui-button" onClick={() => setShowImport(true)}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0">
                  <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
                </svg>
                Kontakte importieren
              </button>}
              <Link className="ui-button ui-button--primary" data-tour="contacts-new" to="/Kontakte/new">Neuer Kontakt</Link>
            </div>
          } />
          <div className="flex flex-wrap items-end gap-3">
            <form key={search} data-tour="contacts-search" className="flex min-w-0 flex-1 flex-wrap items-end gap-2"
              onSubmit={event => {
                event.preventDefault();
                update({ search: new FormData(event.currentTarget).get("search").trim() });
              }}>
              <label className="min-w-0 flex-1 text-sm text-gray-300">
                Kontakte suchen
                <input type="search" name="search" defaultValue={search} placeholder="Name, Firma oder E-Mail"
                  className={`mt-1 block w-full ${fieldClass}`} />
              </label>
              <button type="submit" className="ui-button">Suchen</button>
            </form>
            <label className="text-sm text-gray-300">Kontaktart
              <select className={`mt-1 block w-full ${fieldClass}`} value={type} onChange={event => update({ type: event.target.value })}>
                <option value="">Alle Kontakte</option>
                <option value="company">Firmen</option>
                <option value="person">Privatkontakte</option>
              </select>
            </label>
            <label className="text-sm text-gray-300">Bestandsstatus
              <select className={`mt-1 block w-full ${fieldClass}`} value={status} onChange={event => update({ status: event.target.value })}>
                <option value="">Alle</option>
                <option value="active">Aktiv</option>
                <option value="inactive">Nur archivierte Projekte</option>
              </select>
            </label>
          </div>
          <div data-tour="contacts-list">
            {Number.isInteger(current?.data?.totalCustomers) && <p className="mb-2 text-sm text-gray-400">
              {current.data.totalCustomers.toLocaleString("de-DE")} {current.data.totalCustomers === 1 ? "Kontakt" : "Kontakte"}
            </p>}
            {!current && <p role="status" className="text-sm text-gray-400">Kontakte werden geladen …</p>}
            {current?.error && <p role="alert" className="ui-alert text-sm">Die Kontakte konnten nicht geladen werden.</p>}
            {current?.data && customers.length === 0 && <EmptyState>Keine passenden Kontakte gefunden.</EmptyState>}
            {customers.length > 0 && <div className="overflow-x-auto rounded-lg">
              <table className="responsive-card-table w-full table-fixed text-left text-sm">
                <thead className="bg-gray-800">
                  <tr>{["Kontakt", "E-Mail", "Telefon", "Ort", "Bestandsstatus"].map(label =>
                    <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}</tr>
                </thead>
                <tbody>
                  {customers.map(customer => {
                    const path = `/Kontakte/info/${customer.id}`;
                    const person = customerPersonName(customer);
                    return <tr key={customer.id} data-tour-contact-route={path}
                      className="cursor-pointer border-t border-gray-700 bg-gray-800 hover:bg-gray-700"
                      onClick={event => {
                        if (event.defaultPrevented || event.target.closest("a, button")) return;
                        navigate(path, { state: contactLinkState });
                      }}>
                      <td data-label="Kontakt" className="break-words px-4 py-3">
                        <Link className="ui-link font-semibold" to={path} state={contactLinkState}>{customerDisplayName(customer)}</Link>
                        {customer.companyName && person && <span className="block text-xs text-gray-400">{person}</span>}
                      </td>
                      <td data-label="E-Mail" className="break-all px-4 py-3">{customer.email || "—"}</td>
                      <td data-label="Telefon" className="break-words px-4 py-3">{customer.phoneMobile || customer.phoneLandline || "—"}</td>
                      <td data-label="Ort" className="break-words px-4 py-3">{customer.addresses?.[0]?.city || "—"}</td>
                      <td data-label="Bestandsstatus" className="px-4 py-3"><StatusIndicator tone={customer.customerStatus === "active" ? "success" : "neutral"}>
                        {customerStatusLabels[customer.customerStatus] ?? "—"}
                      </StatusIndicator></td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>}
          </div>
          {!!current?.data && (totalPages > 1 || page > 1) && <nav aria-label="Kontaktlistenseiten" className="flex flex-wrap items-center justify-center gap-3">
            <button type="button" className="ui-button" disabled={page <= 1} onClick={() => update({ page: page - 1 })}>Zurück</button>
            <span className="text-sm text-gray-300">Seite {page} von {totalPages}</span>
            <button type="button" className="ui-button" disabled={page >= totalPages} onClick={() => update({ page: page + 1 })}>Weiter</button>
          </nav>}
        </div>
      </main>
      {showImport && canImport && <CustomerImportDialog onClose={() => setShowImport(false)}
        onImported={() => setRefreshVersion(version => version + 1)} />}
    </div>
  );
}
