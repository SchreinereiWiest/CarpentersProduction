import { customerReferenceWhere, projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import {
  customerAddressData, customerAddressId, customerContactData, firstCustomerAddress
} from "../customers/customer-contact.validation.js";
import {
  createCustomerContact, customerListInclude, updateCustomerContact
} from "../customers/customer-contact.service.js";
import { findExistingContacts } from "../customers/customer-import.service.js";
import { normalizeCustomerEmail } from "../customers/customer-import.validation.js";
import { communicationData } from "../customers/customer-crm.validation.js";
import { validateReferences } from "../customers/customer-crm.controller.js";
import { compact, hasFeature, invalidInput, missingResource, mutationConflict, pageRows } from "./input.js";

const basic = { id: true, customerNumber: true, firstName: true, lastName: true, companyName: true, updatedAt: true };
const contact = {
  ...basic, salutation: true, academicTitle: true, name2: true, phoneLandline: true, phoneMobile: true,
  email: true, preferredContact: true, preferredPostalAddressId: true
};
const addressFields = { id: true, street: true, houseNumber: true, postalCode: true, city: true, country: true, updatedAt: true };

const href = id => `/Kontakte/info/${id}`;
const customerDto = ({ updatedAt, ...row }) => ({ ...row, version: updatedAt, href: href(row.id) });
const addressDto = ({ updatedAt, ...row }) => ({ ...row, version: updatedAt });

export async function listCustomers(db, _context, args) {
  const where = { deletedAt: null };
  if (args.search) {
    const search = args.search.trim();
    where.OR = [
      { customerNumber: { equals: search, mode: "insensitive" } },
      ...["firstName", "lastName", "companyName"].map(field => ({ [field]: { contains: search, mode: "insensitive" } }))
    ];
  }
  const { rows, nextCursor } = await pageRows(db.customer, where, basic, args,
    [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }]);
  return { items: rows.map(customerDto), nextCursor };
}

export async function customerDetails(db, args, personal) {
  const row = await db.customer.findFirst({ where: customerReferenceWhere(args.id), select: personal ? contact : basic });
  if (!row) missingResource();
  const customer = customerDto(row);
  if (!personal) return { customer };
  const { rows, nextCursor } = await pageRows(db.customerAddress, { customerId: row.id, deletedAt: null }, addressFields, args);
  return { customer, addresses: rows.map(addressDto), nextCursor };
}

export async function requireProjectCustomer(db, context, id) {
  const customer = await db.customer.findFirst({
    where: { ...customerReferenceWhere(id), ...(context.actor.role === "user" ? { createdById: context.actor.id } : {}) },
    select: { id: true, updatedAt: true }
  });
  if (!customer) missingResource();
  return customer;
}

const communicationFields = { id: true, subject: true, type: true, source: true, occurredAt: true, createdAt: true, updatedAt: true };
const communicationDto = row => ({
  id: row.id, subject: row.subject?.slice(0, 150) ?? null, type: row.type, source: row.source,
  occurredAt: row.occurredAt ?? row.createdAt, version: row.updatedAt
});
const requireCustomer = async (db, id) => {
  const customer = await db.customer.findFirst({ where: customerReferenceWhere(id), select: { id: true, updatedAt: true } });
  if (!customer) missingResource();
  return customer;
};

export async function listCommunications(db, _context, args) {
  await requireCustomer(db, args.customerId);
  const from = new Date(args.from), to = new Date(args.to);
  if (to <= from || to - from > 90 * 86_400_000) invalidInput();
  const range = { gte: from, lt: to };
  const { rows, nextCursor } = await pageRows(db.communication, {
    customerId: args.customerId, deletedAt: null, OR: [{ occurredAt: range }, { occurredAt: null, createdAt: range }]
  }, communicationFields, args, [{ occurredAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }]);
  return { items: rows.map(communicationDto), nextCursor };
}

export async function communicationDetails(db, _context, args) {
  await requireCustomer(db, args.customerId);
  const row = await db.communication.findFirst({
    where: { id: args.id, customerId: args.customerId, deletedAt: null, source: { in: ["manual", "asterisk"] },
      type: { in: ["phone", "meeting", "note"] } },
    select: { ...communicationFields, content: true, followUpDate: true, createdById: true }
  });
  if (!row) missingResource();
  return { communication: { ...communicationDto(row), content: row.content.slice(0, 1800),
    followUpDate: row.followUpDate, createdById: row.createdById } };
}

async function assertUniqueEmail(db, context, email, id, lock) {
  if (!email) return;
  const tenantId = context.service.tenantId;
  if (lock) {
    const key = `contacts:${tenantId}`;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  if ((await findExistingContacts(db, tenantId, [{ customer: { email } }], id)).length) mutationConflict("CUSTOMER_DUPLICATE");
}

export const target = (kind, row) => ({ kind, id: row.id, version: row.updatedAt });
export function checkVersion(row, expectedVersion) {
  if (!row) missingResource();
  if (Number(new Date(expectedVersion)) !== +row.updatedAt) mutationConflict();
}

function changes(input, allowed) {
  const result = {};
  for (const key of allowed) {
    if (Object.hasOwn(input, key)) {
      const value = input[key];
      result[key] = typeof value === "string" ? value.trim() || null : value;
    }
  }
  return result;
}

const addressKeys = ["street", "houseNumber", "postalCode", "city", "country"];
const contactKeys = Object.keys(contact).filter(field => !["id", "customerNumber", "updatedAt", "preferredPostalAddressId"].includes(field));
const beforeFields = (row, fields) => Object.fromEntries(Object.keys(fields).map(field => [field, row[field] ?? null]));

export async function planCustomer(db, context, operation, args, { executing }) {
  const tenantId = context.service.tenantId;
  const body = changes(args, contactKeys);
  if (args.email !== undefined) body.email = normalizeCustomerEmail(body.email);
  const result = id => ({ id, href: href(id) });
  if (operation === "customers.create") {
    customerContactData(body);
    const address = changes(args.address ?? {}, addressKeys);
    const initialAddress = firstCustomerAddress({ ...address, useFirstAddressAsPostal: args.useFirstAddressAsPostal });
    if (args.address && !initialAddress.address) invalidInput();
    await assertUniqueEmail(db, context, body.email, null, executing);
    return {
      targets: [], before: {}, after: { ...body, address: initialAddress.address, useFirstAddressAsPostal: initialAddress.preferred },
      apply: async () => result((await createCustomerContact(db, { ...body, ...address, useFirstAddressAsPostal: args.useFirstAddressAsPostal }, tenantId, context.actor.id)).id)
    };
  }
  const customer = await db.customer.findFirst({ where: customerReferenceWhere(args.id), include: customerListInclude });
  checkVersion(customer, args.expectedVersion);
  const targets = [target("customer", customer)];
  if (operation === "customers.update") {
    if (args.preferredPostalAddressId !== undefined) {
      body.preferredPostalAddressId = customerAddressId(args.preferredPostalAddressId, "preferredPostalAddressId", customer.addresses);
      const selected = customer.addresses.find(address => address.id === body.preferredPostalAddressId);
      if (selected) {
        firstCustomerAddress({ ...selected, useFirstAddressAsPostal: true });
        targets.push(target("address", selected));
      }
    }
    if (!Object.keys(body).length) invalidInput();
    customerContactData(body, customer);
    if (body.email !== undefined) await assertUniqueEmail(db, context, body.email, customer.id, executing);
    return { targets, before: beforeFields(customer, body), after: body,
      apply: async () => result((await updateCustomerContact(db, customer, body, customer.updatedAt)).id) };
  }

  const address = args.addressId ? customer.addresses.find(row => row.id === args.addressId) : null;
  if (args.addressId) {
    checkVersion(address, args.expectedAddressVersion);
    targets.push(target("address", address));
  }
  const patch = changes(args.address, addressKeys);
  if (!Object.keys(patch).length && !args.makePostal) invalidInput();
  const keepPostal = address && customer.preferredPostalAddressId === address.id;
  const prospective = { ...beforeFields(address ?? {}, Object.fromEntries(addressKeys.map(key => [key, true]))), ...patch };
  const normalized = firstCustomerAddress({ ...prospective, useFirstAddressAsPostal: args.makePostal || Boolean(keepPostal) });
  if (!normalized.address) invalidInput();

  return {
    targets, before: address ? { address: beforeFields(address, patch), preferred: Boolean(keepPostal) } : {},
    after: { address: patch, preferred: Boolean(args.makePostal || keepPostal) },
    apply: async () => {
      // The parent revision also covers separate address edits.
      await db.customer.update({ where: { id: customer.id, deletedAt: null, updatedAt: customer.updatedAt },
        data: { updatedAt: new Date() }, select: { id: true } });
      const saved = address
        ? await db.customerAddress.update({ where: { id: address.id, customerId: customer.id, updatedAt: address.updatedAt, deletedAt: null },
          data: customerAddressData(patch), select: { id: true } })
        : await db.customerAddress.create({ data: { ...customerAddressData(patch), customerId: customer.id }, select: { id: true } });
      if (args.makePostal) await db.customer.update({ where: { id: customer.id }, data: { preferredPostalAddressId: saved.id }, select: { id: true } });
      return { ...result(customer.id), addressId: saved.id };
    }
  };
}

export async function planCommunication(db, context, operation, args) {
  const customer = await requireCustomer(db, args.customerId);
  const targets = [target("customer", customer)];
  const editing = operation === "crm.communications.update";
  const current = editing ? await db.communication.findFirst({
    where: { id: args.id, customerId: customer.id, deletedAt: null, source: { in: ["manual", "asterisk"] },
      type: { in: ["phone", "meeting", "note"] } },
    select: { id: true, updatedAt: true, source: true, type: true, content: true, subject: true, projectId: true, occurredAt: true, followUpDate: true }
  }) : null;
  if (editing) {
    checkVersion(current, args.expectedVersion);
    targets.push(target("communication", current));
  }
  const patch = changes(args, ["type", "subject", "content", "projectId", "followUpDate", "occurredAt"]);
  if (!Object.keys(patch).length || (current?.source === "asterisk" && (Object.keys(patch).length !== 1 || !patch.content))) invalidInput();
  const validated = communicationData(patch, current ?? {});
  await validateReferences(customer.id, validated, db);
  if (validated.projectId) {
    const project = hasFeature(context, "work-preparation") && await db.project.findFirst({
      where: { id: validated.projectId, deletedAt: null, ...projectAccessWhere(context.actor) }, select: { id: true, updatedAt: true }
    });
    if (!project) missingResource();
    targets.push(target("project", project));
  }
  const data = {
    ...validated,
    ...(patch.occurredAt !== undefined && { occurredAt: patch.occurredAt ? new Date(patch.occurredAt) : null })
  };
  const after = current ? Object.fromEntries(Object.keys(patch).map(field => [field, data[field]])) : data;
  return {
    targets, before: current ? beforeFields(current, after) : {}, after,
    apply: async () => {
      const row = current
        ? await db.communication.update({ where: { id: current.id, customerId: customer.id, updatedAt: current.updatedAt, deletedAt: null },
          data: current.source === "asterisk" ? { content: after.content } : after, select: { id: true } })
        : await db.communication.create({ data: { ...data, customerId: customer.id, createdById: context.actor.id }, select: { id: true } });
      return { id: row.id, href: `${href(customer.id)}/crm` };
    }
  };
}
