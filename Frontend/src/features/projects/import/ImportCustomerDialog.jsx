import { useEffect, useRef, useState } from "react";
import axios from "axios";

const inputClass = "mt-1 w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-white focus:border-blue-500";

export default function ImportCustomerDialog({ onClose, onCreated }) {
  const dialogRef = useRef(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const save = async event => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const { data: customer } = await axios.post("/api/customers/new", {
        firstName: firstName.trim(),
        lastName: lastName.trim()
      });
      onCreated(customer);
    } catch (saveError) {
      const response = saveError.response?.data;
      setError(response?.message || response?.error || "Der Kunde konnte nicht angelegt werden.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="import-customer-title"
      onCancel={event => {
        event.preventDefault();
        if (!saving) onClose();
      }}
      className="m-auto w-[min(90vw,26rem)] rounded-xl border border-gray-700 bg-gray-800 p-5 text-white shadow-2xl backdrop:bg-black/60"
    >
      <form onSubmit={save} className="space-y-4">
        <h2 id="import-customer-title" className="text-lg font-semibold">Neuen Kunden erstellen</h2>
        <label className="block text-sm">
          Vorname
          <input required autoComplete="given-name" maxLength={100} value={firstName} onChange={event => setFirstName(event.target.value)} className={inputClass} />
        </label>
        <label className="block text-sm">
          Nachname
          <input required autoComplete="family-name" maxLength={100} value={lastName} onChange={event => setLastName(event.target.value)} className={inputClass} />
        </label>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-gray-600 px-3 py-2 text-sm disabled:opacity-50">Abbrechen</button>
          <button type="submit" disabled={saving || !firstName.trim() || !lastName.trim()} className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold hover:bg-blue-500 disabled:opacity-50">{saving ? "Wird angelegt …" : "Erstellen und auswählen"}</button>
        </div>
      </form>
    </dialog>
  );
}
