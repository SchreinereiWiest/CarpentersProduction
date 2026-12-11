import { formatExposeDate } from "./exposeConfig.js";
import { getExposeCoverText } from "./exposeLayout.js";
import { EXPOSE_PROFILES } from "./exposeProfiles.js";

export const DOCUMENT_STATUSES = {
  draft: "Entwurf",
  released: "Freigegeben"
};

const read = value => String(value ?? "").trim();

export function getDocumentMetadata(expose, project, date = new Date()) {
  const values = expose.documentMetadata ?? {};
  const name = EXPOSE_PROFILES[expose.profileId] ?? "Projektmappe";
  const created = read(values.created);
  const number = read(values.projectNumber || expose.cover.projectNumber || project?.projectNumber);
  const oldStatus = read(expose.coverTextOverrides?.status ?? expose.cover.status).toLowerCase();
  const status = values.status ?? (oldStatus === "freigegeben" ? "released" : "draft");
  return {
    type: name,
    title: read(values.title || getExposeCoverText(expose, "title", project?.title || project?.name)) || name,
    projectNumber: number,
    revision: read(values.revision),
    status: DOCUMENT_STATUSES[status] ?? DOCUMENT_STATUSES.draft,
    created: /^\d{4}-\d{2}-\d{2}$/.test(created) ? formatExposeDate(created) : date.toLocaleDateString("de-DE")
  };
}

export function getDocumentFooterLabels(metadata) {
  if (!metadata) return ["Projektunterlagen", ""];
  return [
    [metadata.type, metadata.projectNumber, metadata.revision ? `Rev. ${metadata.revision}` : ""].filter(Boolean).join(" · "),
    `${metadata.status} · ${metadata.created}`
  ];
}

export function getProjectDocumentUrl(origin, id) {
  if (!id || id === "." || id === "..") return "";
  try {
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return new URL(`/Projects/${encodeURIComponent(id)}`, url.origin).href;
  } catch {
    return "";
  }
}
