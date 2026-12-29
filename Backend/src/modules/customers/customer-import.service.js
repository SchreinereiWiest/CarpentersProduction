import { randomUUID } from "node:crypto";

import prisma from "../../infrastructure/database/prisma.js";

export async function findExistingContacts(database, tenantId, rows, excludeId = null) {
  const numbers = [...new Set(rows.map(row => row.customer?.customerNumber).filter(Boolean))];
  const emails = [...new Set(rows.map(row => row.customer?.email).filter(Boolean))];
  if (!numbers.length && !emails.length) return [];

  return database.$queryRaw`
    SELECT customer_number AS "customerNumber", LOWER(BTRIM(email)) AS email
    FROM customers
    WHERE tenant_id = ${tenantId}::uuid
      AND (${excludeId}::uuid IS NULL OR id <> ${excludeId}::uuid)
      AND (customer_number IN (SELECT jsonb_array_elements_text(${JSON.stringify(numbers)}::jsonb))
        OR LOWER(BTRIM(email)) IN (SELECT jsonb_array_elements_text(${JSON.stringify(emails)}::jsonb)))
  `;
}

function classifyCustomers(rows, existing) {
  const existingNumbers = new Set(existing.map(customer => customer.customerNumber));
  const existingEmails = new Set(existing.map(customer => customer.email));
  const seenNumbers = new Set();
  const seenEmails = new Set();

  return rows.map(row => {
    if (row.invalid) return { status: "invalid", reasons: [row.invalid] };
    const { customerNumber, email } = row.customer;
    const reasons = [];
    if (customerNumber) {
      if (existingNumbers.has(customerNumber)) reasons.push("Kundennummer bereits im Bestand.");
      if (seenNumbers.has(customerNumber)) reasons.push("Kundennummer innerhalb der CSV wiederholt.");
      seenNumbers.add(customerNumber);
    }
    if (email) {
      if (existingEmails.has(email)) reasons.push("E-Mail-Adresse bereits im Bestand.");
      if (seenEmails.has(email)) reasons.push("E-Mail-Adresse innerhalb der CSV wiederholt.");
      seenEmails.add(email);
    }
    return { status: reasons.length ? "duplicate" : "new", reasons };
  });
}

function resultWithLines(outcomes, lineNumbers, { imported = 0, replayed = false } = {}) {
  return {
    total: outcomes.length,
    new: outcomes.filter(row => row.status === "new").length,
    skipped: outcomes.filter(row => row.status === "duplicate").length,
    invalid: outcomes.filter(row => row.status === "invalid").length,
    imported,
    replayed,
    rows: outcomes.map((row, index) => ({ ...row, line: lineNumbers[index] }))
  };
}

const findBatch = (database, digest) => database.customerImportBatch.findUnique({
  where: { tenantId_digest: { digest } },
  select: { result: true }
});

export async function inspectCustomerImport(input, tenantId) {
  const { rows, digest, lineNumbers } = input;
  const result = await prisma.$transaction(async database => {
    const previous = await findBatch(database, digest);
    const outcomes = previous
      ? previous.result.map(item => item.status === "imported"
        ? { status: "duplicate", reasons: ["Diese Zeile wurde mit demselben Import bereits übernommen."] }
        : item)
      : classifyCustomers(rows, await findExistingContacts(database, tenantId, rows));
    return resultWithLines(outcomes, lineNumbers, { replayed: Boolean(previous) });
  });
  result.rows = result.rows.map((row, index) => ({
    ...row,
    values: rows[index].customer ? {
      ...rows[index].customer,
      ...rows[index].address,
      useFirstAddressAsPostal: rows[index].preferred
    } : undefined
  }));
  return result;
}

async function saveNewCustomers(database, rows, outcomes, tenantId, actorId) {
  const contacts = [];
  const addresses = [];
  const postalReferences = [];

  rows.forEach((row, index) => {
    if (outcomes[index].status !== "new") return;
    const customerId = randomUUID();
    contacts.push({ ...row.customer, id: customerId, createdById: actorId, customerStatus: "active" });
    if (row.address) {
      const addressId = randomUUID();
      addresses.push({ ...row.address, id: addressId, customerId });
      if (row.preferred) postalReferences.push({ customer_id: customerId, address_id: addressId });
    }
  });

  if (contacts.length) await database.customer.createMany({ data: contacts });
  if (addresses.length) await database.customerAddress.createMany({ data: addresses });
  if (postalReferences.length) {
    await database.$executeRaw`
      UPDATE customers AS customer
      SET preferred_postal_address_id = postal.address_id
      FROM jsonb_to_recordset(${JSON.stringify(postalReferences)}::jsonb) AS postal(customer_id uuid, address_id uuid)
      WHERE customer.tenant_id = ${tenantId}::uuid AND customer.id = postal.customer_id
    `;
  }
  return contacts.length;
}

export async function executeCustomerImport({ rows, digest, lineNumbers }, tenantId, actorId) {
  const lockKey = `customer-import:${tenantId}`;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async database => {
        await database.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        const previous = await findBatch(database, digest);
        if (previous) {
          const imported = previous.result.filter(row => row.status === "imported").length;
          return resultWithLines(previous.result, lineNumbers, { imported, replayed: true });
        }

        const outcomes = classifyCustomers(rows, await findExistingContacts(database, tenantId, rows));
        const imported = await saveNewCustomers(database, rows, outcomes, tenantId, actorId);
        const completed = outcomes.map(row => row.status === "new" ? { ...row, status: "imported" } : row);
        if (imported) await database.customerImportBatch.create({ data: { digest, result: completed } });
        return resultWithLines(completed, lineNumbers, { imported });
      }, { timeout: 30_000 });
    } catch (error) {
      // Eine parallele Kontaktanlage kann die Kundennummer zwischen Abfrage und Insert belegen.
      if (attempt >= 2 || !["P2002", "P2034"].includes(error.code)) throw error;
    }
  }
}
