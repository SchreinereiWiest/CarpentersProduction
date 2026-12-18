export const identityFields = [
  ["academicTitle", "Titel", "text", 80],
  ["firstName", "Vorname", "text", 100],
  ["lastName", "Nachname", "text", 100],
  ["name2", "Name 2", "text", 200],
  ["companyName", "Firma"]
];

export const contactFields = [
  ["email", "E-Mail", "email"], ["phoneMobile", "Mobil", "tel"], ["phoneLandline", "Festnetz", "tel"],
  ["preferredContact", "Bevorzugter Kontaktweg"], ["source", "Quelle"]
];

export const addressFields = [
  ["street", "Straße"], ["houseNumber", "Hausnummer"], ["postalCode", "Postleitzahl"],
  ["city", "Ort"], ["country", "Land"], ["floor", "Etage"], ["parkingInfo", "Parkhinweise"]
];

const customerDefaults = {
  ...Object.fromEntries([...identityFields, ...contactFields].map(([field]) => [field, ""])),
  salutation: "", preferredPostalAddressId: "", newsletterOptIn: false, customerRating: 0, notes: ""
};

const addressDefaults = {
  ...Object.fromEntries(addressFields.map(([field]) => [field, ""])),
  elevatorAvailable: false
};

const valuesWithDefaults = (defaults, source) => Object.fromEntries(
  Object.entries(defaults).map(([field, fallback]) => [field, source?.[field] ?? fallback])
);

export function customerFormValues(customer, address) {
  return {
    ...valuesWithDefaults(customerDefaults, customer),
    ...valuesWithDefaults(addressDefaults, address),
    addressId: address?.id ?? null,
    useFirstAddressAsPostal: true
  };
}

export const hasCompletePostalAddress = form =>
  [form.street, form.postalCode, form.city].every(value => value.trim());

export function customerFormPayload(form, customer) {
  const values = valuesWithDefaults(customerDefaults, form);
  values.firstName = values.firstName.trim() || null;
  values.lastName = values.lastName.trim() || null;
  for (const field of ["salutation", "academicTitle", "name2"]) values[field] = values[field].trim() || null;

  if (!customer) {
    delete values.preferredPostalAddressId;
    return {
      ...values,
      ...valuesWithDefaults(addressDefaults, form),
      useFirstAddressAsPostal: hasCompletePostalAddress(form) && form.useFirstAddressAsPostal
    };
  }

  if (values.newsletterOptIn === Boolean(customer.newsletterOptIn)) delete values.newsletterOptIn;
  if (values.preferredPostalAddressId === (customer.preferredPostalAddressId ?? "")) delete values.preferredPostalAddressId;
  else values.preferredPostalAddressId ||= null;
  if (!form.addressId) return values;
  return { ...values, ...valuesWithDefaults(addressDefaults, form), addressId: form.addressId };
}
