import axios from "axios";

export const officePath = "/Management/Office";
export const officeApi = (method, path, options = {}) =>
  axios({ method, url: `/api/management/office${path}`, ...options }).then(({ data }) => data);
export const problem = error => error.response?.data?.message || "Die Bürodaten konnten nicht verarbeitet werden.";
export const germanDate = value => value ? new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value)) : "—";
export const euro = value => value == null ? "—" : new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value);
export const statuses = {
  planned: "Geplant", due: "Fällig", overdue: "Überfällig", partial: "Teilweise erfüllt",
  completed: "Abgeschlossen", cancelled: "Storniert"
};
export const customerLabel = customer => customer?.companyName || [customer?.firstName, customer?.lastName].filter(Boolean).join(" ");
export const btn = "rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-700 disabled:opacity-50";
export const primary = "rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium hover:bg-blue-500 disabled:opacity-50";
export const field = "w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm";
export const card = "rounded-xl border border-slate-700 bg-slate-800/60";
