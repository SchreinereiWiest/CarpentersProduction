import axios from "axios";
import { numberPraxisNesting, numberPraxisParts } from "@Engine/nesting/praxisPartNumbers.js";

const endpoint = "/api/praxis";
const requestOptions = { skipOfflineCache: true };
const path = id => `${endpoint}/${encodeURIComponent(id)}`;

export const praxisPath = (id, mode) => id
    ? `/Fertigung/Praxis/${encodeURIComponent(id)}${mode && mode !== "bauteile" ? `?mode=${mode}` : ""}`
    : "/Fertigung/Praxis";

export const listPraxisJobs = signal =>
    axios.get(endpoint, { ...requestOptions, signal }).then(({ data }) => data.jobs);

export const readPraxisJob = (id, signal) =>
    axios.get(path(id), { ...requestOptions, signal }).then(({ data }) => data.job);

export const createPraxisJob = (id, title) =>
    axios.post(endpoint, { id, title }).then(({ data }) => data.job);

export const patchPraxisJob = (id, revision, patch) =>
    axios.patch(path(id), { revision, ...patch }).then(({ data }) => data.job);

export const deletePraxisJob = (id, revision) =>
    axios.delete(path(id), { data: { revision } });

export const praxisError = error => error.response?.data?.message ?? error.message ?? "Der Vorgang konnte nicht gespeichert werden.";

const isStale = job => Boolean(job.nesting.length && job.nestingPartsRevision !== job.partsRevision);

export function createPraxisProductionSource(id, snapshot, mutate) {
    const nestingState = job => ({
        data: job.nesting.length ? numberPraxisNesting(job.nesting, job.parts) : null,
        settings: job.settings,
        stale: isStale(job)
    });
    return {
        kind: "praxis",
        id,
        async loadParts() {
            const { parts, nesting } = snapshot();
            return numberPraxisParts(parts, parts, nesting);
        },
        loadNesting: async () => nestingState(snapshot()),
        saveNesting: async (nesting, { settings, calculated = false }) => ({
            ...nestingState(await mutate({ action: "nesting", nesting, settings, calculated })),
            status: "saved"
        }),
        saveSettings: settings => mutate({ action: "settings", settings }),
        saveNestingStatus: async ({ sheetIndex, stripIds, finished }) => ({
            ...nestingState(await mutate({ action: "nesting-status", sheetIndex, stripIds, finished })),
            status: "saved"
        }),
        saveCutStatus: async ({ sheetIndex, partId, partIds, finished }) => ({
            ...nestingState(await mutate({ action: "cut", sheetIndex, ...(partIds ? { partIds } : { partId }), finished })),
            status: "saved"
        }),
        loadMetadata: async () => ({ praxisId: id, title: snapshot().title })
    };
}
