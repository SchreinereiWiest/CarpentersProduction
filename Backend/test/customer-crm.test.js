import assert from "node:assert/strict";
import test from "node:test";
import { prepareCustomerImport } from "../src/modules/customers/customer-import.validation.js";
import { customerAddressId, customerContactData, firstCustomerAddress } from "../src/modules/customers/customer-contact.validation.js";

import {
  appointmentData,
  communicationData,
  CrmValidationError
} from "../src/modules/customers/customer-crm.validation.js";

test("CRM communication accepts phone and written contact records", () => {
  const phone = communicationData({ type: "phone", content: "Rückruf wegen Angebot" });
  const letter = communicationData({ type: "letter", subject: "Bemusterung", content: "Unterlagen versendet" });
  assert.equal(phone.type, "phone");
  assert.equal(letter.subject, "Bemusterung");
});

test("CRM communication requires content", () => {
  assert.throws(() => communicationData({ type: "email", content: "" }), CrmValidationError);
});

test("CRM appointments validate their time range", () => {
  assert.throws(() => appointmentData({
    title: "Aufmaß",
    startAt: "2026-11-05T10:00:00.000Z",
    endAt: "2026-11-05T09:00:00.000Z"
  }), /nach dem Beginn/);

  const appointment = appointmentData({
    title: "Aufmaß",
    startAt: "2026-11-05T09:00:00.000Z",
    endAt: "2026-11-05T10:00:00.000Z",
    projectId: "project-1"
  });
  assert.equal(appointment.status, "planned");
  assert.equal(appointment.projectId, "project-1");
});

test("Kundenanlage verlangt nur den Nachnamen und normalisiert die neuen Stammdaten", () => {
  assert.throws(() => customerContactData({ companyName: "Muster GmbH", lastName: " " }), {
    statusCode: 400, field: "lastName", message: "Nachname ist erforderlich"
  });
  const result = customerContactData({ firstName: " ", lastName: " Müller ", name2: " Büro Süd ", academicTitle: " Dr. ", salutation: " Frau " });
  assert.equal(result.firstName, null);
  assert.equal(result.lastName, "Müller");
  assert.equal(result.name2, "Büro Süd");
  assert.equal(result.academicTitle, "Dr.");
  assert.equal(result.salutation, "frau");
  assert.throws(() => customerContactData({ lastName: "Müller", salutation: "Prof." }), { statusCode: 400, field: "salutation" });
});

test("Alte Firmen und Clients behalten fehlenden Nachnamen und neue optionale Felder", () => {
  const updated = customerContactData({ notes: "Besprochen", lastName: " " }, { lastName: null, newsletterOptIn: true });
  assert.equal(updated.lastName, null);
  assert.equal(updated.name2, undefined);
  assert.equal(updated.newsletterOptIn, undefined);
  assert.throws(() => customerContactData({ lastName: null }, { lastName: "Müller" }), { statusCode: 400 });
});

test("Newsletter setzt das Datum nur bei neuer Zustimmung und löscht es beim Abmelden", () => {
  const result = customerContactData({ lastName: "Müller", newsletterOptIn: true }, { lastName: "Müller", newsletterOptIn: false });
  assert.ok(result.newsletterOptInAt instanceof Date);
  assert.equal(customerContactData({ newsletterOptIn: true }, { newsletterOptIn: true }).newsletterOptInAt, undefined);
  assert.equal(customerContactData({ newsletterOptIn: false }, { newsletterOptIn: true }).newsletterOptInAt, null);
  assert.throws(() => customerContactData({ lastName: "Müller", newsletterOptIn: "true" }), { statusCode: 400 });
});

test("Postadresse braucht eine eigene aktive ID oder eine vollständige Erstanschrift", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  assert.equal(customerAddressId(id, "preferredPostalAddressId", [{ id }]), id);
  assert.throws(() => customerAddressId(id, "addressId", []), { statusCode: 400, field: "addressId" });
  assert.deepEqual(firstCustomerAddress({}), { address: null, preferred: false });
  assert.equal(firstCustomerAddress({ street: "Hauptstraße", postalCode: "12345", city: "Ulm" }).preferred, true);
  assert.equal(firstCustomerAddress({ street: "Hauptstraße", postalCode: "12345", city: "Ulm", useFirstAddressAsPostal: false }).preferred, false);
  assert.throws(() => firstCustomerAddress({ street: "Hauptstraße", useFirstAddressAsPostal: true }), { statusCode: 400 });
});

test("CSV-Vorbereitung validiert 1.000 Zeilen samt Postadresse und erzeugt einen stabilen Import-Schlüssel", () => {
  const customers = Array.from({ length: 1000 }, (_, index) => ({
    customerNumber: String(index).padStart(6, "0"), companyName: `Firma ${index}`,
    salutation: "Fr.", name2: "Büro Süd", street: "Poststraße", postalCode: "01234", city: "Ulm",
    newsletterOptIn: true
  }));
  const first = prepareCustomerImport({ customers });
  assert.equal(first.rows.length, 1000);
  assert.equal(first.rows[0].customer.customerNumber, "000000");
  assert.equal(first.rows[0].customer.salutation, "frau");
  assert.equal(first.rows[0].customer.newsletterOptIn, false);
  assert.equal(first.rows[0].address.postalCode, "01234");
  assert.ok(first.rows.every(row => row.preferred));

  const withDifferentLineNumbers = prepareCustomerImport({
    customers: customers.map(({ newsletterOptIn: _newsletter, ...row }) => row),
    lineNumbers: customers.map((_, index) => index + 10)
  });
  assert.equal(withDifferentLineNumbers.digest, first.digest);
  assert.equal(withDifferentLineNumbers.lineNumbers.at(-1), 1009);
  assert.throws(() => prepareCustomerImport({ customers: [...customers, customers[0]] }), { statusCode: 400 });
});
