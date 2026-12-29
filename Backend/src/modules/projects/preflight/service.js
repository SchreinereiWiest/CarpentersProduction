import { GetObjectCommand } from "@aws-sdk/client-s3";
import prisma from "../../../infrastructure/database/prisma.js";
import { s3Download } from "../../../infrastructure/storage/s3.js";
import { processStorageDeletions } from "../../../infrastructure/storage/storage-deletion.service.js";
import { getTenantId } from "../../../infrastructure/database/tenant-context.js";
import { publishFileChange } from "../../files/file-change-events.service.js";
import { collectUnusedProjectObjects, lockProjectFiles, rememberDeletedFileVersion } from "../project-file-versions.js";
import { projectAccessWhere } from "../../../middleware/resourceAuthorization.middleware.js";
import { PROJECT_DOCUMENTS } from "../../../../../Engine/src/contracts/project/project-documents.js";
import { exceptionFromFinding, findingConfirmation, findingExceptionKey } from "../../../../../Engine/src/contracts/project/preflight-exceptions.js";
import { PREFLIGHT_CONFIRMATION_REQUIRED } from "../../../../../Engine/src/contracts/project/preflight-workflow.js";
import { getCncConfig } from "../../../../../Engine/src/cabinet/cnc/compiler/cncHelpers.js";
import { PREFLIGHT_ENGINE_VERSION, runPreflight } from "./engine.js";
import { normalizeProfile, preflightError, withCatalogThickness } from "./profile.js";
import { suggestProfile } from "./profile-suggestion.js";
import { activateProject, COMPLETED_STAGE, PRODUCTION_STAGE, updateProjectStage } from "../project.logic.js";
import { classifyPreflight, revisionHash } from "./revision.js";

const projectFields = {
  title: true, description: true, projectNumber: true, projectType: true,
  specialRequirements: true, customerNotes: true, internalNotes: true
};
const fileFields = {
  fileName: true, originalName: true, mimeType: true, fileSize: true, category: true,
  status: true, serverVersion: true, uploadedAt: true, updatedAt: true
};
const runFields = {
  id: true, createdAt: true, createdById: true, revision: true, engineVersion: true,
  summary: true, acknowledgement: true, acknowledgedAt: true, acknowledgedById: true
};
const runOrder = [{ createdAt: "desc" }, { id: "desc" }];
const materialFields = {
  id: true, name: true, kind: true, materialNumber: true, edgeArticleNumber: true, thickness: true, category: true, updatedAt: true,
  edgeMaterialId: true, edgeMaterial: { select: { edgeArticleNumber: true, materialNumber: true } }
};
const transactionOptions = { timeout: 60_000 };
const pick = (source, fields) => Object.fromEntries(Object.keys(fields).map(field => [field, source[field]]));
const immutableJson = value => JSON.parse(JSON.stringify(value));
const isUuid = value => typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const sortIds = { id: "asc" };
const uniqueProjectFile = (files, name) => {
  const matches = files.filter(file => file.fileName === name);
  return matches.length === 1 ? matches[0] : null;
};
const isProjectJson = name => Object.values(PROJECT_DOCUMENTS).some(definition => definition.fileName === name);

async function projectInputs(db, projectId, user) {
  const project = await db.project.findFirst({
    where: { id: projectId, deletedAt: null, ...(user ? projectAccessWhere(user) : {}) },
    select: { ...projectFields, customerId: true, status: true, preflightEpoch: true, preflightProfile: true }
  });
  if (!project) throw preflightError("Projekt nicht gefunden.", 404);
  const files = await db.file.findMany({
    where: { projectId, deletedAt: null },
    select: { ...fileFields, id: true, storageObjectId: true, storageObject: { select: { bucketName: true, objectKey: true } } },
    orderBy: sortIds
  });
  const cncSettings = await db.file.findFirst({
    where: { projectId: null, customerId: null, deletedAt: null, fileName: "settings-cnc.json" },
    select: { id: true, serverVersion: true, updatedAt: true, storageObject: { select: { bucketName: true, objectKey: true } } }
  });
  return { project, files, cncSettings };
}

function revision(inputs, materialRows) {
  const { project, files, cncSettings } = inputs;
  return revisionHash({
    project: pick(project, projectFields), customerId: project.customerId,
    profile: project.preflightProfile, epoch: project.preflightEpoch, files, cncSettings, materials: materialRows
  });
}

function materialsForKeys(db, keys) {
  if (!keys?.length) return [];
  return db.material.findMany({
    where: { OR: [
      { id: { in: keys.filter(isUuid) } },
      { materialNumber: { in: keys } },
      { edgeMaterialId: null, edgeArticleNumber: { in: keys } },
      { edgeMaterial: { is: { edgeArticleNumber: { in: keys } } } }
    ] },
    select: materialFields, orderBy: sortIds
  });
}

function matchingMaterials(catalog, keys) {
  const search = new Set(keys);
  return catalog.filter(material => [
    material.id, material.materialNumber,
    material.edgeMaterial ? material.edgeMaterial.edgeArticleNumber : material.edgeArticleNumber
  ].some(value => search.has(value)));
}

async function currentState(db, projectId, inputs, includeFindings = false) {
  const latest = await db.projectPreflightRun.findFirst({
    where: { projectId }, select: { ...runFields, materialKeys: true, ...(includeFindings && { findings: true }) }, orderBy: runOrder
  });
  if (!latest) return { status: classifyPreflight(null, null, PREFLIGHT_ENGINE_VERSION, inputs.project.preflightProfile), run: null };
  const { materialKeys, ...run } = latest;
  const materials = await materialsForKeys(db, materialKeys);
  return { status: classifyPreflight(run, revision(inputs, materials), PREFLIGHT_ENGINE_VERSION, true), run, materialKeys };
}

export async function projectPreflightSummary(db, projectId, user) {
  const { status, run } = await currentState(db, projectId, await projectInputs(db, projectId, user));
  return {
    status,
    run: run ? { id: run.id, createdAt: run.createdAt, revision: run.revision, acknowledgedAt: run.acknowledgedAt,
      counts: pick(run.summary ?? {}, { error: true, warning: true, blocking: true, notCheckable: true }) } : null
  };
}

export async function requirePreflightConfirmation(db, projectId) {
  const { status } = await currentState(db, projectId, await projectInputs(db, projectId));
  if (status === "review" || status === "released") return;

  const message = {
    failed: "Die aktuelle Projektprüfung enthält sperrende Befunde.",
    stale: "Seit der letzten Prüfung wurde der Projektstand geändert. Eine aktuelle Prüfung fehlt."
  }[status] ?? "Für diesen Projektstand wurde noch keine Prüfung abgeschlossen.";
  throw preflightError(message, 409, PREFLIGHT_CONFIRMATION_REQUIRED);
}

export async function keepLatestPreflightRun(db, projectId, latestId) {
  const id = latestId ?? (await db.projectPreflightRun.findFirst({
    where: { projectId }, orderBy: runOrder, select: { id: true }
  }))?.id;
  if (!id) return;

  // Deleting the runs cascades to their file references. Shared project and
  // snapshot objects remain linked and are kept by the storage collector.
  const older = { projectId, id: { not: id } };
  const references = await db.projectPreflightFile.findMany({
    where: { run: older }, select: { storageObjectId: true }
  });
  await db.projectPreflightRun.deleteMany({ where: older });
  await collectUnusedProjectObjects(db, [...new Set(references.map(file => file.storageObjectId))]);
}

export function getApprovedProductionDocuments(projectId, user) {
  return prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    const inputs = await projectInputs(db, projectId, user);
    if ((await currentState(db, projectId, inputs)).status !== "released") {
      throw preflightError("Für diesen Projektstand ist eine Freigabe im Reiter „Prüfprotokoll“ erforderlich.", 409, "PREFLIGHT_REQUIRED");
    }
    const [partList, cabinets] = await Promise.all(["list.json", "cabinet.json"].map(name =>
      readJson(inputs.files.find(file => file.fileName === name))
    ));
    return { partList, cabinets: cabinets ?? [] };
  }, transactionOptions);
}

async function readJson(file) {
  if (!file) return null;
  try {
    const { Body } = await s3Download.send(new GetObjectCommand({
      Bucket: file.storageObject.bucketName, Key: file.storageObject.objectKey
    }));
    return JSON.parse(await Body.transformToString("utf-8"));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw preflightError(`Datei ${file.fileName ?? "CNC-Einstellungen"} konnte nicht gelesen werden. Bitte erneut versuchen.`, 503);
  }
}

const ensureRunId = id => {
  if (!isUuid(id)) throw preflightError("Prüfprotokoll nicht gefunden.", 404);
};
const findRun = async (db, projectId, id, fields) => {
  ensureRunId(id);
  const run = await db.projectPreflightRun.findFirst({ where: { id, projectId }, select: fields });
  if (!run) throw preflightError("Prüfprotokoll nicht gefunden.", 404);
  return run;
};

export function getPreflight(projectId, user, cabinetView) {
  return prisma.$transaction(async db => {
    const inputs = await projectInputs(db, projectId, user);
    if (cabinetView) {
      const { status, run } = await currentState(db, projectId, inputs, true);
      return { status, run, documents: Object.fromEntries(["cabinet.json", "cabinetWorkspace.json"].map(name => {
        const file = uniqueProjectFile(inputs.files, name);
        return [name, file ? { id: file.id, version: file.serverVersion } : null];
      })) };
    }
    const [state, history, materials] = await Promise.all([
      currentState(db, projectId, inputs),
      db.projectPreflightRun.findMany({ where: { projectId }, select: runFields, orderBy: runOrder }),
      db.material.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, kind: true, materialNumber: true, thickness: true, edgeMaterialId: true, edgeArticleNumber: true } })
    ]);
    return { status: state.status, run: state.run, profile: inputs.project.preflightProfile, projectStatus: inputs.project.status,
      projectTitle: inputs.project.title, history, materials, restoreRevision: revision(inputs, []),
      profileRevision: revisionHash(inputs.project.preflightProfile) };
  }, { isolationLevel: "RepeatableRead" });
}

export function getPreflightProfileSuggestion(projectId, user) {
  return prisma.$transaction(async db => {
    const { files, cncSettings } = await projectInputs(db, projectId, user);
    const [cabinets, workspace, config, materials] = await Promise.all([
      readJson(uniqueProjectFile(files, "cabinet.json")),
      readJson(uniqueProjectFile(files, "cabinetWorkspace.json")),
      readJson(cncSettings),
      db.material.findMany({ select: materialFields, orderBy: sortIds })
    ]);
    return suggestProfile({ cabinets, workspace, materials, cncConfig: cabinet => getCncConfig(cabinet, config ?? {}) });
  }, { ...transactionOptions, isolationLevel: "RepeatableRead" });
}

const confirmationsByFinding = exceptions => new Map(exceptions.filter(item => item.finding).map(item =>
  [findingExceptionKey(item.finding), item]
));
const runConflict = () => preflightError(
  "Der Prüfstand wurde geändert. Bitte den aktuellen Prüfstand laden und den Befund erneut öffnen.", 409, "PREFLIGHT_CONFLICT"
);
const auditConfirmation = (db, projectId, user, action, metadata) => db.auditLog.create({ data: {
  actorUserId: user.id, action: `project.preflight.finding.${action}`, entityType: "Project", entityId: projectId, metadata
} });

export function savePreflightProfile(projectId, user, input, expectedProfileRevision) {
  return prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    const { project } = await projectInputs(db, projectId, user);
    const profileRevision = revisionHash(project.preflightProfile);
    const profileConflict = () => preflightError("Das Soll-Profil wurde geändert. Bitte das aktuelle Profil erneut öffnen.", 409, "PREFLIGHT_CONFLICT");
    if (expectedProfileRevision != null && expectedProfileRevision !== profileRevision) throw profileConflict();
    const materials = await db.material.findMany({ select: { id: true, thickness: true } });
    const profile = normalizeProfile(input, materials);
    const previous = confirmationsByFinding(project.preflightProfile?.exceptions ?? []);
    const next = confirmationsByFinding(profile.exceptions);
    for (const [key, item] of next) {
      if (previous.get(key)?.reason !== item.reason) {
        throw preflightError("Bestätigungen können nur am aktuellen Befund gespeichert werden.");
      }
    }
    const removed = [...previous].filter(([key]) => !next.has(key));
    if (removed.length && expectedProfileRevision !== profileRevision) throw profileConflict();
    if (removed.length && (await currentState(db, projectId, await projectInputs(db, projectId, user))).status === "released") {
      throw preflightError("Bestätigungen eines freigegebenen Prüfstands bitte direkt am Befund zurücknehmen.", 409);
    }
    for (const [, item] of removed) {
      await auditConfirmation(db, projectId, user, "revoke", { profileRevision, finding: item.finding, reason: item.reason });
    }
    if (revisionHash(profile) !== profileRevision) {
      await db.project.update({ where: { id: projectId }, data: { preflightProfile: profile, preflightEpoch: { increment: 1 } } });
    }
    return profile;
  });
}

async function persistPreflightRun(db, projectId, user, inputs, includeFindings = false) {
  if (!inputs.project.preflightProfile) throw preflightError("Bitte zuerst ein Soll-Profil speichern.");

  const [cabinets, partList, workspace, cncSettings, materials] = await Promise.all([
    readJson(uniqueProjectFile(inputs.files, "cabinet.json")),
    readJson(uniqueProjectFile(inputs.files, "list.json")),
    readJson(uniqueProjectFile(inputs.files, "cabinetWorkspace.json")),
    readJson(inputs.cncSettings),
    db.material.findMany({ select: materialFields, orderBy: sortIds })
  ]);
  const profile = withCatalogThickness(inputs.project.preflightProfile, materials);
  const result = runPreflight({
    cabinets, partList, workspace, profile, materials, cncConfig: cabinet => getCncConfig(cabinet, cncSettings ?? {})
  });
  const run = await db.projectPreflightRun.create({
    data: {
      projectId, createdById: user.id, profile, projectSnapshot: pick(inputs.project, projectFields),
      engineVersion: PREFLIGHT_ENGINE_VERSION, revision: revision(inputs, matchingMaterials(materials, result.materialKeys)),
      materialKeys: result.materialKeys, findings: immutableJson(result.findings), summary: result.summary
    },
    select: { ...runFields, ...(includeFindings && { findings: true }) }
  });
  if (inputs.files.length) {
    await db.projectPreflightFile.createMany({ data: inputs.files.map(file => ({
      runId: run.id, fileId: file.id, storageObjectId: file.storageObjectId, lastFileVersion: file.serverVersion, metadata: immutableJson(pick(file, fileFields))
    })) });
  }
  const completed = await db.managementProjectStage.findFirst({
    where: { projectId, stageId: COMPLETED_STAGE }, select: { id: true }
  });
  if (inputs.project.status === "archive" || completed) await keepLatestPreflightRun(db, projectId, run.id);
  return run;
}

export function createPreflightRun(projectId, user) {
  return prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    return persistPreflightRun(db, projectId, user, await projectInputs(db, projectId, user));
  }, transactionOptions);
}

export function changePreflightFinding(projectId, user, runId, index, input) {
  return prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    const inputs = await projectInputs(db, projectId, user);
    const state = await currentState(db, projectId, inputs, true);
    if (!["failed", "review", "released"].includes(state.status) ||
        state.run.id !== runId || state.run.revision !== input?.revision) throw runConflict();

    const finding = state.run.findings[index];
    if (!finding) throw preflightError("Befund nicht gefunden.", 404);
    if (state.status === "released" && input.confirmNewRelease !== true) {
      throw preflightError("Für den neuen Prüfstand ist eine erneute Fertigungsfreigabe erforderlich. Bitte die Änderung bestätigen.", 409, "PREFLIGHT_RELEASE_CONFIRMATION");
    }
    const { project } = inputs;
    const profile = project.preflightProfile;
    let exception;
    let exceptions;
    if (input.action === "accept") {
      exception = exceptionFromFinding(finding);
      if (!exception || findingExceptionKey(exception.finding).length > 16000) {
        throw preflightError("Dieser Befund kann nicht als Ausnahme bestätigt werden.");
      }
      if (profile.exceptions.length >= 200) throw preflightError("Maximal 200 projektspezifische Ausnahmen sind möglich.");
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (reason.length > 500) throw preflightError("Die Begründung darf höchstens 500 Zeichen umfassen.");
      exception = { ...exception, reason };
      exceptions = [...profile.exceptions, exception];
    } else if (input.action === "revoke" && finding.severity === "exception") {
      exception = findingConfirmation({ ...finding, severity: finding.originalSeverity }, confirmationsByFinding(profile.exceptions));
      if (!exception) throw runConflict();
      exceptions = profile.exceptions.filter(item => item !== exception);
    } else {
      throw preflightError("Für diesen Befund ist die Aktion nicht zulässig.");
    }

    inputs.project = { ...project, ...await db.project.update({
      where: { id: projectId },
      data: { preflightProfile: { ...profile, exceptions }, preflightEpoch: { increment: 1 } },
      select: { preflightProfile: true, preflightEpoch: true }
    }) };
    const run = await persistPreflightRun(db, projectId, user, inputs, true);
    const changedConfirmation = confirmationsByFinding([exception]);
    const confirmed = run.findings.some(item => item.severity === (input.action === "accept" ? "exception" : finding.originalSeverity)
      && findingConfirmation({ ...item, severity: item.originalSeverity ?? item.severity }, changedConfirmation));
    const latestInputs = await projectInputs(db, projectId, user);
    const [updatedState, previousMaterials] = await Promise.all([
      currentState(db, projectId, latestInputs),
      materialsForKeys(db, state.materialKeys)
    ]);
    const previousRevision = revision({ ...latestInputs, project: {
      ...latestInputs.project, preflightProfile: project.preflightProfile, preflightEpoch: project.preflightEpoch
    } }, previousMaterials);
    if (!confirmed || previousRevision !== state.run.revision || updatedState.status === "stale" || updatedState.run?.id !== run.id) {
      throw runConflict();
    }
    await auditConfirmation(db, projectId, user, input.action, {
      runId, revision: state.run.revision, finding: exception.finding, reason: exception.reason, resultRunId: run.id
    });
    return { status: updatedState.status, run };
  }, transactionOptions);
}

export function getPreflightRun(projectId, user, id) {
  return prisma.$transaction(async db => {
    await projectInputs(db, projectId, user);
    return findRun(db, projectId, id, { ...runFields, findings: true, profile: true, projectSnapshot: true });
  });
}

export function releasePreflightRun(projectId, user, id, reason) {
  return prisma.$transaction(async db => {
    ensureRunId(id);
    await lockProjectFiles(db, projectId);
    const state = await currentState(db, projectId, await projectInputs(db, projectId, user));
    if (state.run?.id !== id || !["review", "released"].includes(state.status)) {
      throw preflightError("Nur der aktuelle Prüfstand ohne sperrende Befunde kann freigegeben werden.", 409);
    }
    if (state.status === "released") return state.run;
    const note = typeof reason === "string" ? reason.trim() : "";
    if ((state.run.summary.warning || state.run.summary.notCheckable) && !note) {
      throw preflightError("Warnungen und offene Prüfgrundlagen mit Begründung bestätigen.");
    }
    if (note.length > 2000) throw preflightError("Die Begründung darf höchstens 2000 Zeichen umfassen.");
    const now = new Date();
    const run = await db.projectPreflightRun.update({
      where: { id }, data: { acknowledgement: note || null, acknowledgedById: user.id, acknowledgedAt: now },
      select: runFields
    });
    await activateProject(db, projectId, now);
    await updateProjectStage(db, projectId, PRODUCTION_STAGE);
    return run;
  });
}

export async function deletePreflightRun(projectId, user, id) {
  const objects = await prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    await projectInputs(db, projectId, user);
    const run = await findRun(db, projectId, id, { id: true, files: { select: { storageObjectId: true } } });
    const latest = await db.projectPreflightRun.findFirst({ where: { projectId }, orderBy: runOrder, select: { id: true } });
    if (latest?.id === id) {
      await db.project.update({ where: { id: projectId }, data: { preflightEpoch: { increment: 1 } } });
    }
    await db.projectPreflightRun.delete({ where: { id } });
    return collectUnusedProjectObjects(db, run.files.map(file => file.storageObjectId));
  }, transactionOptions);
  void processStorageDeletions(objects).catch(error => console.error("Preflight storage deletion:", error));
}

export async function restorePreflightSnapshot(projectId, user, id, expectedRevision) {
  const result = await prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    const inputs = await projectInputs(db, projectId, user);
    const run = await findRun(db, projectId, id, { id: true, projectSnapshot: true, profile: true, files: true });
    if (expectedRevision !== revision(inputs, [])) {
      throw preflightError("Das Projekt wurde seit der Bestätigung verändert. Bitte neu laden und erneut bestätigen.", 409);
    }
    const currentFiles = new Map(inputs.files.map(file => [file.id, file]));
    const retained = new Set(run.files.map(file => file.fileId));
    const removed = inputs.files.filter(file => !retained.has(file.id));
    if (removed.length) {
      for (const file of removed) await rememberDeletedFileVersion(db, file);
      await db.file.deleteMany({ where: { projectId, id: { in: removed.map(file => file.id) } } });
    }
    const updated = [];
    for (const snapshot of run.files) {
      const current = currentFiles.get(snapshot.fileId);
      if (current?.storageObjectId === snapshot.storageObjectId &&
          revisionHash(pick(current, fileFields)) === revisionHash(snapshot.metadata)) continue;
      const { serverVersion, updatedAt: _updatedAt, uploadedAt, ...metadata } = snapshot.metadata;
      const existing = current ?? await db.file.findFirst({ where: { projectId, id: snapshot.fileId } });
      const data = {
        ...metadata, storageObjectId: snapshot.storageObjectId, deletedAt: null,
        serverVersion: Math.max(existing?.serverVersion ?? 0, snapshot.lastFileVersion, serverVersion) + 1
      };
      const entry = existing
        ? await db.file.update({ where: { id: existing.id }, data })
        : await db.file.create({
          data: { ...data, id: snapshot.fileId, projectId, customerId: inputs.project.customerId, uploadedById: user.id,
            uploadedAt: new Date(uploadedAt) }
        });
      updated.push(entry);
    }
    await db.project.update({
      where: { id: projectId },
      data: { ...run.projectSnapshot, preflightProfile: run.profile, preflightEpoch: { increment: 1 } }
    });
    const orphanIds = [
      ...removed.map(file => file.storageObjectId),
      ...updated.map(file => currentFiles.get(file.id)?.storageObjectId).filter(Boolean)
    ];
    const orphans = await collectUnusedProjectObjects(db, orphanIds);
    await db.auditLog.create({ data: {
      actorUserId: user.id, action: "project.preflight.restore", entityType: "Project", entityId: projectId, metadata: { runId: id }
    } });
    return { removed, updated, orphans };
  }, transactionOptions);

  for (const [action, files] of [["deleted", result.removed], ["updated", result.updated]]) {
    for (const file of files) publishFileChange({
      tenantId: getTenantId(), projectId, action, fileId: file.id, fileName: file.fileName, serverVersion: file.serverVersion,
      resourceType: isProjectJson(file.fileName) ? "project-json" : "asset"
    });
  }
  void processStorageDeletions(result.orphans).catch(error => console.error("Preflight restore storage deletion:", error));
}

