import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import SideBar from "../../../shared/components/sideBar.jsx";
import { PageHeader } from "../../../shared/components/ui/WorkspaceUi.jsx";
import { useEditorHistory, useUnsavedEditorWarning } from "../../../shared/workspace/editor-history.js";
import { useEditorForm } from "../../../shared/workspace/editor-commands.js";

const contactFields = [
    ["firstName", "Vorname"], ["lastName", "Nachname"], ["companyName", "Firma"],
    ["email", "E-Mail", "email"], ["phoneMobile", "Mobil", "tel"], ["phoneLandline", "Festnetz", "tel"],
    ["preferredContact", "Bevorzugter Kontaktweg"], ["source", "Quelle"]
];
const addressFields = [
    ["street", "Straße"], ["houseNumber", "Hausnummer"], ["postalCode", "Postleitzahl"],
    ["city", "Ort"], ["country", "Land"], ["floor", "Etage"], ["parkingInfo", "Parkhinweise"]
];
const inputClass = "mt-1 block w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)]";

const emptyContact = {
    firstName: "",
    lastName: "",
    companyName: "",
    email: "",
    phoneMobile: "",
    phoneLandline: "",
    preferredContact: "",
    newsletterOptIn: false,
    customerRating: 0,
    source: "",
    notes: "",
    street: "",
    houseNumber: "",
    postalCode: "",
    city: "",
    country: "",
    floor: "",
    elevatorAvailable: false,
    parkingInfo: "",
    addressId: null,
};

function EditContacts() {
    const { userid } = useParams();
    const [params] = useSearchParams();
    const requestedAddress = params.get("adresse");
    return <EditContactForm key={`${userid}:${requestedAddress}`} userid={userid} requestedAddress={requestedAddress} />;
}

function EditContactForm({ userid, requestedAddress }) {

    const navigate = useNavigate();
    const { state } = useLocation();
    const returnTo = state?.contactPath ?? `/Kontakte/info/${userid}`;

    const [customer, setCustomer] = useState(null);

    const editor = useEditorHistory(emptyContact);
    const { reset } = editor;
    const form = editor.history.present;
    const setField = (field, value) => editor.commit(current => ({ ...current, [field]: value }));
    const savePending = useRef(false);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState("");
    const formRef = useEditorForm({ page: true, editor, busy: saving, enabled: Boolean(customer) });
    useUnsavedEditorWarning(editor.canUndo);

    useEffect(() => {
        let active = true;
        axios.get(`/api/customers/get/${userid}`).then(({ data }) => {
            if (!active) return;
            const loaded = data.customer;
            if (!loaded) throw new Error("Kontakt fehlt.");
            const addresses = loaded.addresses?.filter(address => !address.deletedAt) ?? [];
            const address = requestedAddress
                ? addresses.find(address => address.id === requestedAddress)
                : addresses[0];
            if (requestedAddress && !address) {
                setSaveError("Die ausgewählte Adresse gehört nicht zu diesem Kontakt oder ist nicht mehr verfügbar.");
                return;
            }
            setCustomer(loaded);
            reset({
                firstName: loaded.firstName ?? emptyContact.firstName,
                lastName: loaded.lastName ?? emptyContact.lastName,
                companyName: loaded.companyName ?? emptyContact.companyName,
                email: loaded.email ?? emptyContact.email,
                phoneMobile: loaded.phoneMobile ?? emptyContact.phoneMobile,
                phoneLandline: loaded.phoneLandline ?? emptyContact.phoneLandline,
                preferredContact: loaded.preferredContact ?? emptyContact.preferredContact,
                newsletterOptIn: loaded.newsletterOptIn ?? emptyContact.newsletterOptIn,
                customerRating: loaded.customerRating ?? emptyContact.customerRating,
                source: loaded.source ?? emptyContact.source,
                notes: loaded.notes ?? emptyContact.notes,
                street: address?.street ?? emptyContact.street,
                houseNumber: address?.houseNumber ?? emptyContact.houseNumber,
                postalCode: address?.postalCode ?? emptyContact.postalCode,
                city: address?.city ?? emptyContact.city,
                country: address?.country ?? emptyContact.country,
                floor: address?.floor ?? emptyContact.floor,
                elevatorAvailable: address?.elevatorAvailable ?? emptyContact.elevatorAvailable,
                parkingInfo: address?.parkingInfo ?? emptyContact.parkingInfo,
                addressId: address?.id ?? null
            });
        }).catch(() => {
            if (active) setSaveError("Der Kontakt konnte nicht geladen werden.");
        });
        return () => { active = false; };
    }, [userid, requestedAddress, reset]);

    const handleSubmit = async event => {
        event.preventDefault();
        if (savePending.current || !customer) return;
        savePending.current = true;
        setSaving(true);
        setSaveError("");
        try {
            await axios.post(`/api/customers/update/${userid}`, form, { withCredentials: true });
            if (state?.contactPath) navigate(-1);
            else navigate(returnTo, { replace: true });
        } catch (error) {
            setSaveError(error.response?.data?.message || "Der Kontakt konnte nicht gespeichert werden.");
        } finally {
            savePending.current = false;
            setSaving(false);
        }
    };
    const textFields = fields => fields.map(([field, label, type = "text"]) => (
        <label key={field} className="text-sm">{label}
            <input type={type} className={inputClass} value={form[field]} onChange={event => setField(field, event.target.value)} />
        </label>
    ));

    return (
        <div className="flex h-dvh overflow-hidden bg-gray-900 text-white">
            <SideBar selected={5} />
            <main className="min-w-0 flex-1 overflow-y-auto">
                <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-7">
                    <PageHeader title="Kontakt bearbeiten" backTo={returnTo} backLabel="Kontakt" backState={state} />
                    {saveError && <p role="alert" className="ui-alert text-sm">{saveError}</p>}
                    {!customer && !saveError && <p role="status" className="text-sm text-gray-400">Kontakt wird geladen …</p>}
                    {customer && <form ref={formRef} {...editor.captureProps} data-tour="contact-form" onSubmit={handleSubmit} className="space-y-4">
                        <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
                            <fieldset className="grid content-start gap-3 rounded-xl border border-gray-700 bg-gray-800 p-4 sm:grid-cols-2" disabled={saving}>
                                <legend className="px-2 font-semibold">Stammdaten</legend>
                                {textFields(contactFields)}
                                <label className="text-sm">Bewertung (0–5)
                                    <input type="number" min="0" max="5" className={inputClass} value={form.customerRating}
                                        onChange={event => setField("customerRating", Number(event.target.value))} />
                                </label>
                                <label className="flex items-center gap-2 text-sm">
                                    <input type="checkbox" checked={form.newsletterOptIn}
                                        onChange={event => setField("newsletterOptIn", event.target.checked)} />
                                    Newsletter
                                </label>
                                <label className="text-sm sm:col-span-2">Interne Kundennotiz
                                    <textarea rows={3} className={inputClass} value={form.notes}
                                        onChange={event => setField("notes", event.target.value)} />
                                </label>
                            </fieldset>
                            {form.addressId && <fieldset className="grid content-start gap-3 rounded-xl border border-gray-700 bg-gray-800 p-4 sm:grid-cols-2" disabled={saving}>
                                <legend className="px-2 font-semibold">Adresse</legend>
                                {textFields(addressFields)}
                                <label className="flex items-center gap-2 text-sm">
                                    <input type="checkbox" checked={form.elevatorAvailable}
                                        onChange={event => setField("elevatorAvailable", event.target.checked)} />
                                    Aufzug vorhanden
                                </label>
                            </fieldset>}
                        </div>
                        <div className="flex flex-wrap justify-end gap-2">
                            <Link className="ui-button" to={returnTo} state={state}>Abbrechen</Link>
                            <button type="submit" className="ui-button ui-button--primary" data-editor-save disabled={saving}>
                                {saving ? "Wird gespeichert …" : "Speichern"}
                            </button>
                        </div>
                    </form>}
                </div>
            </main>
        </div>
    );
}

export default EditContacts;
