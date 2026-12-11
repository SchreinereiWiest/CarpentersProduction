import { day } from "../../../../../Engine/src/management/utils/dates.mjs";
import { invalid, uuid } from "../services/validation/values.js";
import { cents, positiveAmount } from "./cash.js";

export const invoiceTypes = ["invoice", "partial_invoice"];
export const issuedStatuses = ["sent", "accepted"];
export const invoiceInclude = { customer: { select: { companyName: true, firstName: true, lastName: true } } };
const label = customer => customer?.companyName || [customer?.firstName, customer?.lastName].filter(Boolean).join(" ");
export const sourceKeyFor = (type, id) => `office:${type}:${id}`;
export const sourceIdOf = row => row.sourceKey?.split(":")[2];

export function invoiceEligible(document) {
  return invoiceTypes.includes(document.documentType) && issuedStatuses.includes(document.status) && document.currency === "EUR";
}

export function sourceSnapshot(type, document) {
  return type === "paperless"
    ? { checksum: document.checksum, version: document.remoteVersionId }
    : { gross: document.totals?.gross ?? null, due: day(document.dueAt), type: document.documentType };
}

export function sourceIssue(row, document) {
  if (!row.sourceKey) return null;
  if (!document) return "Quelldokument fehlt oder ist nicht verfügbar.";
  if (row.source === "commercial" && !invoiceEligible(document)) {
    if (document.status === "paid") return "Rechnung als bezahlt markiert. Ist-Zahlung prüfen und erfassen.";
    return "Rechnung storniert oder für die Planung nicht mehr freigegeben.";
  }
  if (row.source === "paperless" && document.status === "dismissed") return "Beleg wurde im Eingang ausgeblendet.";
  if (row.source === "commercial" && Boolean(row.sourceSnapshot?.overlap) !== Boolean(document.hasPartial)) {
    return "Abschlagsrechnungen geändert. Offenen Zahlbetrag prüfen.";
  }
  const current = sourceSnapshot(row.source, document);
  if (Object.entries(current).some(([field, value]) => value !== row.sourceSnapshot?.[field])) return "Quelldokument geändert. Planung prüfen.";
  return null;
}

async function hasPartials(db, document) {
  if (document.documentType !== "invoice") return false;
  const target = document.commissionId ? { commissionId: document.commissionId }
    : document.projectId ? { projectId: document.projectId } : { customerId: document.customerId, projectId: null, commissionId: null };
  return Boolean(await db.commercialDocument.findFirst({
    where: { ...target, documentType: "partial_invoice", status: { in: [...issuedStatuses, "paid"] } }, select: { id: true }
  }));
}

export async function planSource(db, req, type, rawId) {
  const id = uuid(rawId)?.toLowerCase();
  if (!id) invalid("Beleg fehlt.");
  if (type === "paperless") {
    const document = await db.paperlessDocument.findFirst({ where: { id } });
    if (!document) invalid("Beleg nicht gefunden.", 404);
    return {
      eligible: document.status !== "dismissed", kind: "expense", title: document.title,
      counterparty: document.correspondent, date: day(document.remoteCreatedAt), dueDate: "", amount: "",
      projectId: document.projectId, customerId: document.customerId, source: type, sourceId: id,
      href: `/api/paperless/documents/${id}/content`, snapshot: sourceSnapshot(type, document)
    };
  }
  if (type !== "commercial" || !req.license?.features?.includes("crm")) invalid("Belegquelle nicht verfügbar.", 403);
  const document = await db.commercialDocument.findFirst({ where: { id }, include: invoiceInclude });
  if (!document) invalid("Rechnung nicht gefunden.", 404);
  const requiresNetOfAdvances = await hasPartials(db, document);
  return {
    eligible: invoiceEligible(document), kind: "income", title: [document.documentNumber, document.title].filter(Boolean).join(" · "),
    counterparty: label(document.customer), date: day(document.issuedAt), dueDate: day(document.dueAt),
    amount: requiresNetOfAdvances ? "" : document.totals?.gross ?? "", projectId: document.projectId,
    customerId: document.customerId, commissionId: document.commissionId, source: type, sourceId: id,
    href: `/Belege/${id}`, requiresNetOfAdvances,
    snapshot: { ...sourceSnapshot(type, document), overlap: requiresNetOfAdvances }
  };
}

export function validateSourceAmount(source, amount, confirmed) {
  if (source.source !== "commercial") return;
  const gross = cents(positiveAmount(source.snapshot.gross));
  if (source.requiresNetOfAdvances) {
    if (confirmed !== true || cents(amount) > gross) invalid("Bitte den tatsächlich zahlbaren Bruttorest nach Abschlägen bestätigen.");
  } else if (cents(amount) !== gross) {
    invalid("Der Zahlbetrag muss dem Bruttobetrag der freigegebenen Rechnung entsprechen.");
  }
}

export async function sourceDocuments(db, rows, crm) {
  const idsFor = source => [...new Set(rows.filter(row => row.source === source && row.sourceKey).map(sourceIdOf))];
  const paperless = await db.paperlessDocument.findMany({
    where: { id: { in: idsFor("paperless") } }, select: { id: true, checksum: true, remoteVersionId: true, status: true }
  });
  const commercial = crm ? await db.commercialDocument.findMany({
    where: { id: { in: idsFor("commercial") } },
    select: { id: true, customerId: true, projectId: true, commissionId: true, documentType: true,
      status: true, currency: true, totals: true, dueAt: true }
  }) : [];
  const finals = commercial.filter(document => document.documentType === "invoice");
  if (finals.length) {
    const partials = await db.commercialDocument.findMany({
      where: {
        documentType: "partial_invoice", status: { in: [...issuedStatuses, "paid"] },
        customerId: { in: [...new Set(finals.map(document => document.customerId))] }
      },
      select: { customerId: true, projectId: true, commissionId: true }
    });
    const targetKey = row => row.commissionId || row.projectId || row.customerId;
    const withPartials = new Set(partials.map(targetKey));
    for (const document of finals) document.hasPartial = withPartials.has(targetKey(document));
  }
  return new Map([...paperless.map(doc => [sourceKeyFor("paperless", doc.id), doc]),
    ...commercial.map(doc => [sourceKeyFor("commercial", doc.id), doc])]);
}
