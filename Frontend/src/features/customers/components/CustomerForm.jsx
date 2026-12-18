import { useId, useRef, useState } from "react";
import { Link } from "react-router";
import SideBar from "../../../shared/components/sideBar.jsx";
import { PageHeader } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useEditorForm } from "../../../shared/workspace/editor-commands.js";
import { customerAddressLabel, customerSalutationLabels } from "../crm/customerCrmUtils.js";
import {
  addressFields, contactFields, customerFormPayload, customerFormValues, hasCompletePostalAddress, identityFields
} from "./customerFormModel.js";

const inputClass = "mt-1 block w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)] aria-invalid:border-red-400";

function FormSection({ label, children }) {
  return (
    <fieldset className="@container min-w-0 rounded-xl border border-gray-700 bg-gray-800 p-4">
      <legend className="px-2 font-semibold">{label}</legend>
      <div className="grid content-start gap-3 @sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function CustomerFormPage({ title, backTo, backLabel, backState, children }) {
  return (
    <div className="flex h-dvh overflow-hidden bg-gray-900 text-white">
      <SideBar selected={5} />
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-7">
          <PageHeader title={title} backTo={backTo} backLabel={backLabel} backState={backState} />
          {children}
        </div>
      </main>
    </div>
  );
}

export default function CustomerForm({ customer, address, backTo, backState, save, onSaved }) {
  const editor = useEditorHistory(() => customerFormValues(customer, address));
  const form = editor.history.present;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const pending = useRef(false);
  const formRef = useEditorForm({ page: true, editor, busy: saving });
  const formId = useId();
  useUnsavedEditorWarning(editor.canUndo || saving, { guardHistory: true });

  const setField = (field, value) => {
    editor.commit(current => ({ ...current, [field]: value }));
    if (error?.field === field) setError(null);
  };
  const lastNameRequired = !customer || Boolean(customer.lastName?.trim());
  const activeAddresses = customer?.addresses?.filter(item => !item.deletedAt) ?? [];
  const submit = async event => {
    event.preventDefault();
    if (pending.current) return;
    const invalidField = lastNameRequired && !form.lastName.trim() ? "lastName"
      : Object.hasOwn(customerSalutationLabels, form.academicTitle.trim().toLowerCase()) ? "academicTitle" : null;
    if (invalidField) {
      setError({
        field: invalidField,
        message: invalidField === "lastName" ? "Nachname ist erforderlich" : "Bitte Anrede und Titel getrennt angeben."
      });
      formRef.current?.elements.namedItem(invalidField)?.focus();
      return;
    }
    pending.current = true;
    setSaving(true);
    setError(null);
    let result;
    try {
      result = await save(customerFormPayload(form, customer));
    } catch (problem) {
      const details = problem.response?.data;
      setError({ field: details?.field, message: details?.message || details?.error || "Der Kontakt konnte nicht gespeichert werden." });
      if (details?.field) formRef.current?.elements.namedItem(details.field)?.focus?.();
      return;
    } finally {
      pending.current = false;
      setSaving(false);
    }
    editor.reset(form);
    onSaved(result);
  };

  const fieldError = field => error?.field === field ? {
    "aria-invalid": true, "aria-describedby": `${formId}-error`
  } : {};
  const textFields = fields => fields.map(([field, label, type = "text", maxLength]) => (
    <label key={field} className="text-sm">{label}{field === "lastName" && lastNameRequired ? " *" : ""}
      <input type={type} name={field} className={inputClass} value={form[field]} maxLength={maxLength}
        aria-required={field === "lastName" && lastNameRequired ? true : undefined}
        list={field === "academicTitle" ? `${formId}-titles` : undefined}
        {...fieldError(field)} onChange={event => setField(field, event.target.value)} />
    </label>
  ));

  return (
    <form ref={formRef} {...editor.captureProps} data-tour="contact-form" onSubmit={submit} className="space-y-4">
      {error && <p id={`${formId}-error`} role="alert" className="ui-alert text-sm">{error.message}</p>}
      <fieldset disabled={saving} className="grid min-w-0 gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
        <FormSection label="Stammdaten">
          <label className="text-sm">Anrede
            <select name="salutation" className={inputClass} value={form.salutation} {...fieldError("salutation")}
              onChange={event => setField("salutation", event.target.value)}>
              <option value="">Keine Angabe</option>
              {Object.entries(customerSalutationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {textFields(identityFields)}
          <datalist id={`${formId}-titles`}>
            {["Dr.", "Prof.", "Prof. Dr."].map(title => <option key={title} value={title} />)}
          </datalist>
        </FormSection>
        <FormSection label="Kontakt">
          {textFields(contactFields)}
        </FormSection>
        <FormSection label="Adressen">
          {customer && (
            <label className="text-sm @sm:col-span-2">Postadresse
              <select name="preferredPostalAddressId" className={inputClass} value={form.preferredPostalAddressId}
                {...fieldError("preferredPostalAddressId")} disabled={!activeAddresses.length}
                onChange={event => setField("preferredPostalAddressId", event.target.value)}>
                <option value="">{activeAddresses.length ? "Keine Postadresse ausgewählt" : "Keine Adresse vorhanden"}</option>
                {activeAddresses.map((item, index) => (
                  <option key={item.id} value={item.id}>{customerAddressLabel(item) || `Adresse ${index + 1}`}</option>
                ))}
              </select>
            </label>
          )}
          {(!customer || address) && <>
            <p className="text-sm text-gray-300 @sm:col-span-2">
              {customer ? `Adresse bearbeiten: ${customerAddressLabel(address) || "Adresse"}` : "Erste Anschrift (optional)"}
            </p>
            {textFields(addressFields)}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.elevatorAvailable}
                onChange={event => setField("elevatorAvailable", event.target.checked)} />
              Aufzug vorhanden
            </label>
            {!customer && hasCompletePostalAddress(form) && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="useFirstAddressAsPostal" checked={form.useFirstAddressAsPostal}
                  onChange={event => setField("useFirstAddressAsPostal", event.target.checked)} />
                Diese Adresse als Postadresse verwenden
              </label>
            )}
          </>}
        </FormSection>
        <FormSection label="Sonstiges & Einwilligungen">
          <label className="text-sm">Bewertung (0–5)
            <input type="number" min="0" max="5" className={inputClass} value={form.customerRating}
              onChange={event => setField("customerRating", Number(event.target.value))} />
          </label>
          <label className="text-sm @sm:col-span-2">Interne Kundennotiz
            <textarea rows={3} className={inputClass} value={form.notes}
              onChange={event => setField("notes", event.target.value)} />
          </label>
          <fieldset className="min-w-0 @sm:col-span-2" {...fieldError("newsletterOptIn")}>
            <legend className="mb-1 text-sm">Newsletter</legend>
            <div className="inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-gray-600 bg-gray-900 p-1">
              {[false, true].map(optIn => (
                <label key={String(optIn)} className="cursor-pointer">
                  <input type="radio" name={`${formId}-newsletter`} checked={form.newsletterOptIn === optIn}
                    onChange={() => setField("newsletterOptIn", optIn)} className="peer sr-only" />
                  <span className="block rounded-md px-3 py-2 text-sm peer-checked:bg-gray-700 peer-checked:font-semibold peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--ui-accent)]">
                    {optIn ? "Angemeldet" : "Nicht angemeldet"}
                  </span>
                </label>
              ))}
            </div>
            {form.newsletterOptIn && !customer?.newsletterOptIn && (
              <p className="mt-1 text-xs text-gray-300">Mit der Anmeldung wird die erteilte Einwilligung zum Newsletter erfasst.</p>
            )}
          </fieldset>
        </FormSection>
      </fieldset>
      <div className="flex flex-wrap justify-end gap-2">
        <Link className="ui-button" to={backTo} state={backState}>Abbrechen</Link>
        <button type="submit" className="ui-button ui-button--primary" data-editor-save disabled={saving}>
          {saving ? "Wird gespeichert …" : "Speichern"}
        </button>
      </div>
    </form>
  );
}
