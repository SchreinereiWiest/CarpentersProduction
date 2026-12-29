import { array, choice, day, fingerprint, flag, integer, nullable, object, page, text, timestamp, uuid } from "./input.js";

import { read, write, management, registry } from "./operation-contract.js";
import { EXTENDED_READS, EXTENDED_MUTATIONS } from "./extended-contracts.js";

const task = ["Aufgaben", null, "CONFIDENTIAL", "own/team"];
const customer = ["Kunden", "crm", "PERSONAL", "customer"];
const communication = ["Kommunikation", "crm", "CONFIDENTIAL", "customer"];
const project = ["Projekte", "work-preparation", "CONFIDENTIAL", "own/project"];
const calendar = ["Kalender", "work-preparation", "PERSONAL", "own/team/project"];
const protocol = ["Aktionsfreigaben", "service-api", "CONFIDENTIAL", "own/run"];

const taskDetails = { title: text(200, { minLength: 1 }), info: nullable(text(1500)), dueDate: nullable(day) };
const taskChange = { id: uuid, expectedVersion: integer(1, 2_147_483_647) };
const versioned = { id: uuid, expectedVersion: timestamp };
const taskList = {
  ...page, view: choice("mine", "created", "accessible"), area: choice("office", "general"),
  status: choice("active", "open", "in_progress", "blocked", "completed"),
  due: choice("today", "overdue", "none"), search: text(100, { minLength: 1 }), projectId: uuid
};
const taskFields = ["id", "title", "status", "dueDate", "updatedAt", "version", "participants", "projectId", "href"];
const basicFields = ["id", "customerNumber", "firstName", "lastName", "companyName", "version", "href"];
const contactFields = Object.fromEntries(Object.entries({
  firstName: 100, lastName: 100, companyName: 160, academicTitle: 80, name2: 200,
  email: 254, phoneMobile: 60, phoneLandline: 60, preferredContact: 40
}).map(([key, maxLength]) => [key, nullable(text(maxLength))]));
contactFields.salutation = nullable(choice("herr", "frau", "neutral"));
const addressFields = Object.fromEntries(Object.entries({
  street: 160, houseNumber: 20, postalCode: 20, city: 100, country: 80
}).map(([key, limit]) => [key, nullable(text(limit))]));
const address = object(addressFields);
const noteFields = {
  type: choice("phone", "meeting", "note"), subject: nullable(text(150)), content: text(1800, { minLength: 1 }),
  occurredAt: nullable(timestamp), followUpDate: nullable(day), projectId: nullable(uuid)
};
const projectFields = ["id", "title", "projectNumber", "status", "startDate", "installationDate", "completionDate", "version", "href"];
const projectDetails = { title: text(200, { minLength: 1 }), description: nullable(text(1000)), customerId: uuid };
const timeRange = { ...page, from: timestamp, to: timestamp };
const eventFields = ["id", "title", "type", "scope", "startAt", "endAt", "allDay", "isPrivate", "busy", "version", "projectId", "conflict"];
const eventChanges = {
  title: text(200, { minLength: 1 }), description: nullable(text(700)), startAt: timestamp, endAt: timestamp, allDay: flag
};
const personalEvent = { ...eventChanges, type: choice("appointment", "other"), isPrivate: flag };
const productionEvent = { ...eventChanges, type: choice("measurement", "planning", "appointment"), projectId: uuid };
const draftRef = object({ id: uuid }, ["id"]);

export const BUSINESS_OPERATIONS = {
  ...EXTENDED_READS,
  "integration.mutation.prepare": { method: "POST", path: "/mutations/prepare", risk: "prepare",
    ...registry("Entwurf vorbereiten", ...protocol, object({ operation: text(64), args: object({}), idempotencyKey: uuid },
      ["operation", "args", "idempotencyKey"]), ["draft"]) },
  "integration.mutation.status": { method: "POST", path: "/mutations/status", risk: "status",
    ...registry("Entwurfstatus lesen", ...protocol, object({ id: uuid, operation: text(64), idempotencyKey: uuid }), ["draft"]) },
  "integration.mutation.execute": { method: "POST", path: "/mutations/execute", risk: "execute",
    ...registry("Freigegebenen Entwurf übernehmen", ...protocol, object({ id: uuid, fingerprint }, ["id", "fingerprint"]), ["draft"]) },
  "integration.mutation.cancel": { method: "POST", path: "/mutations/cancel", risk: "cancel",
    ...registry("Entwurf abbrechen", ...protocol, draftRef, ["draft"]) },
  "tasks.list": read("/tasks/list", "Aufgaben auflisten", ...task, object(taskList), taskFields),
  "tasks.search": read("/tasks/search", "Aufgaben suchen", ...task, object(taskList, ["search"]), taskFields),
  "tasks.today": read("/tasks/today", "Fällige Aufgaben", ...task, object({ ...page, date: day, area: taskList.area }), taskFields),
  "tasks.read.team": read("/tasks/team", "Firmenaufgaben lesen", ...task, object(taskList), taskFields),
  "tasks.read": read("/tasks/details", "Aufgabe lesen", ...task, object({ ...page, id: uuid }, ["id"]),
    [...taskFields, "info", "activities"]),
  "integration.daily_briefing": read("/briefing/daily", "Tagesübersicht lesen", ...task, object({ date: day }),
    ["date", "timeZone", "from", "to", "generatedAt", "tasks", "calendar", "projects"]),
  "customers.list.basic": read("/customers/list", "Kunden auflisten", ...customer, object(page), basicFields, management),
  "customers.search.basic": read("/customers/search", "Kunden suchen", ...customer,
    object({ ...page, search: text(100, { minLength: 2 }) }, ["search"]), basicFields, management),
  "customers.read.basic": read("/customers/basic", "Kundenbasis lesen", ...customer, draftRef, basicFields, management),
  "customers.read.personal": read("/customers/personal", "Kontaktdaten lesen", ...customer,
    object({ id: uuid, ...page }, ["id"]), [...basicFields, ...Object.keys(contactFields), "addresses", "preferredPostalAddressId"], management),
  "crm.communications.list": read("/crm/communications/list", "Kontakthistorie lesen", ...communication,
    object({ ...page, customerId: uuid, from: timestamp, to: timestamp }, ["customerId", "from", "to"]), ["id", "type", "subject", "source", "occurredAt", "version"], management),
  "crm.communications.read": read("/crm/communications/details", "Gesprächsnotiz lesen", ...communication,
    object({ customerId: uuid, id: uuid }, ["customerId", "id"]), ["id", "type", "subject", "source", "content", "version", "occurredAt", "followUpDate"], management),
  "projects.list": read("/projects/list", "Projekte auflisten", ...project,
    object({ ...page, status: choice("inactive", "active", "archive") }), projectFields),
  "projects.search": read("/projects/search", "Projekte suchen", ...project,
    object({ ...page, status: choice("inactive", "active", "archive"), search: text(100, { minLength: 2 }) }, ["search"]), projectFields),
  "projects.read": read("/projects/details", "Projektübersicht lesen", ...project, draftRef,
    [...projectFields, "customerId", "phase", "plannedStart", "plannedEnd", "preflight", "procurement", "tasks"]),
  "projects.read.procurement": { ...read("/projects/procurement", "Projektbezogenen Einkauf prüfen",
    "Projekte", "shop", "CONFIDENTIAL", "project", draftRef, ["status", "items", "open", "version", "updatedAt"]),
    additionalFeatures: ["work-preparation"] },
  "calendar.read.own": read("/calendar/own", "Eigene Termine lesen", ...calendar, object(timeRange, ["from", "to"]), eventFields),
  "calendar.read.company": read("/calendar/company", "Firmenkalender lesen", ...calendar, object(timeRange, ["from", "to"]), eventFields),
  "calendar.read.production": read("/calendar/production", "Produktionskalender lesen", ...calendar, object(timeRange, ["from", "to"]), eventFields)
};

export const MUTATION_OPERATIONS = {
  ...EXTENDED_MUTATIONS,
  "tasks.create": write("Aufgabe anlegen", ...task,
    object({ ...taskDetails, projectId: uuid, isOffice: flag, isPrivate: flag, assigneeIds: array(uuid, 20) }, ["title"]),
    [...Object.keys(taskDetails), "projectId", "isOffice", "isPrivate", "assigneeIds"]),
  "tasks.assign": write("Aufgabe zuweisen", ...task,
    object({ ...taskChange, assigneeIds: array(uuid, 20) }, ["id", "expectedVersion", "assigneeIds"]), ["assigneeIds"]),
  "tasks.update": write("Aufgabe ändern", ...task, object({ ...taskChange, ...taskDetails }, ["id", "expectedVersion"]), Object.keys(taskDetails)),
  "tasks.complete": write("Aufgabenstatus ändern", ...task,
    object({ ...taskChange, status: choice("open", "in_progress", "blocked", "completed") }, ["id", "expectedVersion", "status"]), ["status"]),
  "customers.create": write("Kunde anlegen", ...customer,
    object({ ...contactFields, address, useFirstAddressAsPostal: flag }, ["lastName"]), [...Object.keys(contactFields), "address", "useFirstAddressAsPostal"], management),
  "customers.update": write("Kundenstammdaten ändern", ...customer,
    object({ ...versioned, ...contactFields, preferredPostalAddressId: nullable(uuid) }, ["id", "expectedVersion"]),
    [...Object.keys(contactFields), "preferredPostalAddressId"], management),
  "customers.addresses.create": write("Adresse anlegen", ...customer,
    object({ ...versioned, address, makePostal: flag }, ["id", "expectedVersion", "address"]), ["address", "makePostal"], management),
  "customers.addresses.update": write("Adresse korrigieren", ...customer,
    object({ ...versioned, addressId: uuid, expectedAddressVersion: timestamp, address, makePostal: flag },
      ["id", "expectedVersion", "addressId", "expectedAddressVersion", "address"]), ["address", "makePostal"], management),
  "crm.communications.create": write("Gesprächsnotiz erfassen", ...communication,
    object({ customerId: uuid, ...noteFields }, ["customerId", "content"]), Object.keys(noteFields), management),
  "crm.communications.update": write("Gesprächsnotiz korrigieren", ...communication,
    object({ ...versioned, customerId: uuid, ...noteFields }, ["id", "expectedVersion", "customerId"]), Object.keys(noteFields), management),
  "projects.create": write("Leeres Projekt anlegen", ...project,
    object(projectDetails, ["customerId", "title"]), Object.keys(projectDetails)),
  "projects.update": write("Projektdaten ändern", ...project,
    object({ ...versioned, ...projectDetails, installationDate: nullable(day), stageId: choice("inbox", "planning") }, ["id", "expectedVersion"]),
    [...Object.keys(projectDetails), "installationDate", "stageId"]),
  "calendar.create.own": write("Eigenen Termin anlegen", ...calendar,
    object(personalEvent, ["title", "startAt", "endAt"]), Object.keys(personalEvent)),
  "calendar.update.own": write("Eigenen Termin ändern", ...calendar,
    object({ ...versioned, ...personalEvent }, ["id", "expectedVersion"]), Object.keys(personalEvent)),
  "calendar.create.production": write("Projekttermin planen", ...calendar,
    object(productionEvent, ["projectId", "type", "startAt", "endAt"]), Object.keys(productionEvent), ["admin"]),
  "calendar.update.production": write("Projekttermin verschieben", ...calendar,
    object({ ...versioned, ...productionEvent }, ["id", "expectedVersion"]), Object.keys(productionEvent), ["admin"])
};
