import { isPartGroup } from "../../../../Engine/src/shared/part-list.js";
import { getPraxisPartNumbers, numberPraxisParts } from "../../../../Engine/src/nesting/praxisPartNumbers.js";
import { isNestingStale } from "../../../../Engine/src/nesting/partListFreshness.js";
import { countUnplacedParts, getPlacedCutParts, setCutPartsFinished } from "../../../../Engine/src/nesting/cutStatus.js";
import { getPlacedNestingStrips, setNestingStripsFinished } from "../../../../Engine/src/nesting/nestingStatus.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
export const PRACTICE_PART_LIMIT = 5000;

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const invalid = message => fail(400, message);
const notFound = () => fail(404, "Praxis-Vorgang nicht gefunden.");
const conflict = () => fail(409, "Der Vorgang wurde inzwischen geändert. Lade den aktuellen Stand, bevor du erneut speicherst.");

const summary = { id: true, title: true, revision: true, createdAt: true, updatedAt: true };
const details = { ...summary, parts: true, nesting: true, settings: true, partsRevision: true, nestingPartsRevision: true };

export function validatePraxisId(id) {
    if (typeof id !== "string" || !UUID.test(id)) throw notFound();
    return id;
}

function readTitle(value) {
    const title = typeof value === "string" ? value.trim() : "";
    if (!title || title.length > 120) throw invalid("Gib einen Titel mit maximal 120 Zeichen ein.");
    return title;
}

function readRevision(value) {
    if (!Number.isSafeInteger(value) || value < 1) throw invalid("Die Version des Vorgangs fehlt oder ist ungültig.");
    return value;
}

function readParts(parts) {
    if (!Array.isArray(parts) || parts.length > PRACTICE_PART_LIMIT) throw invalid("Die Teileliste ist ungültig oder zu groß.");
    const ids = new Set();
    let count = 0;
    function validate(part, child = false) {
        if (!object(part) || !["string", "number"].includes(typeof part.PID) || !String(part.PID).trim() ||
            ids.has(String(part.PID)) || typeof part.Objektname !== "string" || !part.Objektname.trim() ||
            !Number.isSafeInteger(part.Anzahl) || part.Anzahl < 1) {
            throw invalid("Jede Position benötigt einen Namen, eine eindeutige PID und eine positive ganze Menge.");
        }
        ids.add(String(part.PID));
        if (isPartGroup(part)) {
            if (child || !Array.isArray(part.Children)) throw invalid("Die Gruppenstruktur ist ungültig.");
            part.Children.forEach(item => validate(item, true));
        } else {
            if (["L", "B", "T"].some(field => typeof part[field] !== "number" || !Number.isFinite(part[field]) || part[field] <= 0)) {
                throw invalid("Alle Bauteilmaße müssen größer als 0 mm sein.");
            }
            count += part.Anzahl;
            if (count > PRACTICE_PART_LIMIT) throw invalid(`Ein Praxis-Vorgang unterstützt bis zu ${PRACTICE_PART_LIMIT} Bauteile.`);
        }
    }
    parts.forEach(part => validate(part));
    return parts;
}

function readSettings(settings) {
    if (!Array.isArray(settings) || settings.length > PRACTICE_PART_LIMIT || !settings.every(object)) {
        throw invalid("Die Nesting-Einstellungen sind ungültig.");
    }
    return settings;
}

const hasPartIdentity = plate => object(plate?.original) &&
    Number.isSafeInteger(plate.id) && plate.id >= 0;
const validStrip = strip => object(strip) && Array.isArray(strip.plates) && strip.plates.length > 0 &&
    strip.plates.every(hasPartIdentity);

function readNesting(nesting) {
    if (!Array.isArray(nesting) || !nesting.length || nesting.length > PRACTICE_PART_LIMIT || !nesting.every(sheet =>
        object(sheet) && Array.isArray(sheet.plates) && sheet.plates.every(hasPartIdentity) &&
        Array.isArray(sheet.strips) && sheet.strips.every(validStrip) &&
        Array.isArray(sheet.nestingPlates) && sheet.nestingPlates.every(board =>
            object(board) && Array.isArray(board.strips) && board.strips.every(validStrip)) &&
        object(sheet.settings)
    )) throw invalid("Der Nesting-Plan ist ungültig.");
    return nesting;
}

function mutationData(current, input) {
    switch (input.action) {
        case "rename":
            return { title: readTitle(input.title) };
        case "parts":
            return {
                parts: numberPraxisParts(readParts(input.parts), current.parts, current.nesting),
                partsRevision: { increment: 1 }
            };
        case "settings":
            return { settings: readSettings(input.settings) };
        case "nesting": {
            const nesting = readNesting(input.nesting);
            const currentParts = (input.calculated === true || current.nestingPartsRevision === current.partsRevision)
                && !isNestingStale(current.parts, nesting);
            return {
                nesting,
                settings: readSettings(input.settings),
                nestingPartsRevision: currentParts ? current.partsRevision : null
            };
        }
        case "nesting-status": {
            if (current.nestingPartsRevision !== current.partsRevision) {
                throw fail(409, "Aktualisiere das Nesting nach der Änderung der Teileliste.");
            }
            const { sheetIndex, stripIds, finished } = input;
            if (!Number.isSafeInteger(sheetIndex) || typeof finished !== "boolean" || !Array.isArray(stripIds) ||
                !stripIds.length || stripIds.length > PRACTICE_PART_LIMIT || !stripIds.every(id =>
                    (Number.isSafeInteger(id) && id >= 0) || (typeof id === "string" && id.length > 0))) {
                throw invalid("Die ausgewählten Strips sind ungültig.");
            }
            const placed = getPlacedNestingStrips(current.nesting[sheetIndex]);
            const ids = new Set(stripIds.map(String));
            const strips = [...ids].map(id => placed.get(id));
            if (ids.size !== stripIds.length || strips.some(strip => !strip)) {
                throw invalid("Mindestens ein gewählter Strip ist im gespeicherten Nesting nicht platziert.");
            }
            return { nesting: setNestingStripsFinished(current.nesting, sheetIndex, strips, finished) };
        }
        case "cut": {
            if (current.nestingPartsRevision !== current.partsRevision || countUnplacedParts(current.nesting)) {
                throw fail(409, "Berechne oder vervollständige das Nesting vor dem Zuschnitt.");
            }
            const { sheetIndex, partId, partIds = [partId], finished } = input;
            const placed = getPlacedCutParts(Number.isSafeInteger(sheetIndex) ? current.nesting[sheetIndex] : null);
            if (typeof finished !== "boolean" || !Array.isArray(partIds) ||
                !partIds.length || partIds.length > PRACTICE_PART_LIMIT || new Set(partIds).size !== partIds.length ||
                !partIds.every(id => Number.isSafeInteger(id) && placed.get(String(id)))) {
                throw invalid("Mindestens ein gewähltes Bauteil ist im gespeicherten Zuschnitt nicht vorhanden.");
            }
            return { nesting: setCutPartsFinished(current.nesting, sheetIndex, partIds, finished) };
        }
        default:
            throw invalid("Diese Aktion wird im Praxis-Vorgang nicht unterstützt.");
    }
}

export function createPraxisService(database) {
    const jobs = database.praxisNestingJob;
    return {
        list: () => jobs.findMany({ select: summary, orderBy: [{ updatedAt: "desc" }, { id: "asc" }] }),
        async get(id) {
            const result = await jobs.findUnique({ where: { id: validatePraxisId(id) }, select: details });
            if (!result) throw notFound();
            return result;
        },
        async create(input, userId) {
            const id = validatePraxisId(input.id);
            const title = readTitle(input.title);
            try {
                return await jobs.create({ data: { id, title, createdById: userId }, select: details });
            } catch (error) {
                if (error.code !== "P2002") throw error;
                const previous = await jobs.findFirst({ where: { id, createdById: userId }, select: details });
                if (!previous) throw conflict();
                return previous;
            }
        },
        async update(id, input) {
            const revision = readRevision(input.revision);
            return database.$transaction(async transaction => {
                const records = transaction.praxisNestingJob;
                const current = await records.findUnique({ where: { id: validatePraxisId(id) }, select: details });
                if (!current) throw notFound();
                if (current.revision !== revision) throw conflict();
                const data = mutationData(current, input);
                const [updated] = await records.updateManyAndReturn({
                    where: { id, revision },
                    data: { ...data, revision: { increment: 1 } },
                    select: details
                });
                if (!updated) throw conflict();
                return updated;
            });
        },
        async remove(id, version) {
            const revision = readRevision(version);
            const { count } = await jobs.deleteMany({ where: { id: validatePraxisId(id), revision } });
            if (count) return;
            if (await jobs.findUnique({ where: { id }, select: { id: true } })) throw conflict();
            throw notFound();
        }
    };
}

export function authorizePraxisTicket(job, ticket) {
    if (job.revision !== ticket.praxisRevision) throw conflict();
    if (job.nestingPartsRevision !== job.partsRevision || countUnplacedParts(job.nesting)) {
        throw fail(409, "Berechne oder vervollständige das Nesting vor dem Etikettendruck.");
    }
    const pid = String(ticket.pid ?? "");
    const instance = String(ticket.instanceId ?? "");
    const part = pid && instance && job.nesting.flatMap(sheet => sheet.nestingPlates
        .flatMap(board => board.strips.flatMap(strip => strip.plates)))
        .find(plate => String(plate.id) === instance && String(plate.original?.PID) === pid)?.original;
    if (!part) throw notFound();
    return getPraxisPartNumbers(job.parts, job.nesting).get(String(part._cncBasePid ?? part.PID));
}
