import { CrmValidationError } from "./customer-crm.validation.js";

const contactFields = [
    "companyName", "email", "phoneMobile", "phoneLandline",
    "preferredContact", "customerRating", "source", "notes"
];
const addressFields = [
    "street", "houseNumber", "postalCode", "city", "country",
    "floor", "elevatorAvailable", "parkingInfo"
];
const salutations = new Set(["herr", "frau", "neutral"]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function invalid(field, message) {
    return Object.assign(new CrmValidationError(message), { field });
}

export function optionalText(value, field, label, maxLength) {
    if (value == null) return value;
    if (typeof value !== "string" || value.includes("\u0000")) {
        throw invalid(field, `${label} enthält einen ungültigen Wert.`);
    }
    if (value.trim().length > maxLength) throw invalid(field, `${label} darf höchstens ${maxLength} Zeichen enthalten.`);
    return value.trim() || null;
}

export function customerNameData(body) {
    return {
        firstName: optionalText(body.firstName, "firstName", "Vorname", 100),
        lastName: optionalText(body.lastName, "lastName", "Nachname", 100)
    };
}

export function customerCorrespondenceData(body) {
    const salutation = optionalText(body.salutation, "salutation", "Anrede", 20)?.toLowerCase()
        ?? (body.salutation === undefined ? undefined : null);
    if (salutation && !salutations.has(salutation)) {
        throw invalid("salutation", "Bitte eine gültige Anrede auswählen.");
    }
    const academicTitle = optionalText(body.academicTitle, "academicTitle", "Titel", 80);
    if (salutations.has(academicTitle?.toLowerCase())) {
        throw invalid("academicTitle", "Bitte Anrede und Titel getrennt angeben.");
    }
    return { salutation, academicTitle, name2: optionalText(body.name2, "name2", "Name 2", 200) };
}

export function customerContactData(body, existing) {
    const data = Object.fromEntries(contactFields.map(field => [field, body[field]]));
    const names = customerNameData(body);
    if ((!existing || (existing.lastName?.trim() && names.lastName !== undefined)) && !names.lastName) {
        throw invalid("lastName", "Nachname ist erforderlich");
    }
    Object.assign(data, names, customerCorrespondenceData(body));

    if (body.newsletterOptIn !== undefined) {
        if (typeof body.newsletterOptIn !== "boolean") {
            throw invalid("newsletterOptIn", "Bitte einen gültigen Newsletter-Status auswählen.");
        }
        if (body.newsletterOptIn !== existing?.newsletterOptIn) {
            data.newsletterOptIn = body.newsletterOptIn;
            data.newsletterOptInAt = body.newsletterOptIn ? new Date() : null;
        }
    }
    return data;
}

export function customerAddressData(body) {
    return Object.fromEntries(addressFields.map(field => [field, body[field]]));
}

export function customerAddressId(value, field, addresses) {
    if (value == null || value === "") return value === undefined ? undefined : null;
    const id = typeof value === "string" && uuid.test(value) ? value.toLowerCase() : null;
    if (!id || !addresses.some(address => address.id === id)) {
        throw invalid(field, "Die ausgewählte Adresse gehört nicht zu diesem Kontakt oder ist nicht mehr verfügbar.");
    }
    return id;
}

export function firstCustomerAddress(body) {
    const address = customerAddressData(body);
    if (Object.entries(address).some(([field, value]) => value != null
        && typeof value !== (field === "elevatorAvailable" ? "boolean" : "string"))) {
        throw invalid("addressId", "Die Anschrift enthält einen ungültigen Wert.");
    }
    const complete = [address.street, address.postalCode, address.city].every(value => typeof value === "string" && value.trim());
    if (body.useFirstAddressAsPostal !== undefined && typeof body.useFirstAddressAsPostal !== "boolean") {
        throw invalid("preferredPostalAddressId", "Bitte eine gültige Postadresse auswählen.");
    }
    if (body.useFirstAddressAsPostal && !complete) {
        throw invalid("preferredPostalAddressId", "Bitte Straße, Postleitzahl und Ort für die Postadresse angeben.");
    }
    return {
        address: Object.values(address).some(value => typeof value === "string" ? value.trim() : value) ? address : null,
        preferred: complete && body.useFirstAddressAsPostal !== false
    };
}
