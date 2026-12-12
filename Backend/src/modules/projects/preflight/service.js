import { GetObjectCommand } from "@aws-sdk/client-s3";
import prisma from "../../../infrastructure/database/prisma.js";
import { s3Download } from "../../../infrastructure/storage/s3.js";
import { processStorageDeletions } from "../../../infrastructure/storage/storage-deletion.service.js";
import { getTenantId } from "../../../infrastructure/database/tenant-context.js";
import { publishFileChange } from "../../files/file-change-events.service.js";
import { collectUnusedProjectObjects, lockProjectFiles, rememberDeletedFileVersion } from "../project-file-versions.js";
import { projectAccessWhere } from "../../../middleware/resourceAuthorization.middleware.js";
import { PROJECT_DOCUMENTS } from "../../../../../Engine/src/contracts/project/project-documents.js";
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
  const [files, cncSettings] = await Promise.all([
    db.file.findMany({
      where: { projectId, deletedAt: null },
      select: { ...fileFields, id: true, storageObjectId: true, storageObject: { select: { bucketName: true, objectKey: true } } },
      orderBy: sortIds
    }),
    db.file.findFirst({
      where: { projectId: null, customerId: null, deletedAt: null, fileName: "settings-cnc.json" },
      select: { id: true, serverVersion: true, updatedAt: true, storageObject: { select: { bucketName: true, objectKey: true } } }
    })
  ]);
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

async function currentState(db, projectId, inputs) {
  const latest = await db.projectPreflightRun.findFirst({
    where: { projectId }, select: { ...runFields, materialKeys: true }, orderBy: runOrder
  });
  if (!latest) return { status: classifyPreflight(null, null, PREFLIGHT_ENGINE_VERSION, inputs.project.preflightProfile), run: null };
  const { materialKeys, ...run } = latest;
  const materials = await materialsForKeys(db, materialKeys);
  return { status: classifyPreflight(run, revision(inputs, materials), PREFLIGHT_ENGINE_VERSION, true), run };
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

export function getPreflight(projectId, user) {
  return prisma.$transaction(async db => {
    const inputs = await projectInputs(db, projectId, user);
    const [state, history, materials] = await Promise.all([
      currentState(db, projectId, inputs),
      db.projectPreflightRun.findMany({ where: { projectId }, select: runFields, orderBy: runOrder }),
      db.material.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, kind: true, materialNumber: true, thickness: true, edgeMaterialId: true, edgeArticleNumber: true } })
    ]);
    return { ...state, profile: inputs.project.preflightProfile, projectStatus: inputs.project.status,
      projectTitle: inputs.project.title, history, materials, restoreRevision: revision(inputs, []) };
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

export function savePreflightProfile(projectId, user, input) {
  return prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    const { project } = await projectInputs(db, projectId, user);
    const materials = await db.material.findMany({ select: { id: true, thickness: true } });
    const profile = normalizeProfile(input, materials);
    if (revisionHash(profile) !== revisionHash(project.preflightProfile)) {
      await db.project.update({ where: { id: projectId }, data: { preflightProfile: profile, preflightEpoch: { increment: 1 } } });
    }
    return profile;
  });
}

export function createPreflightRun(projectId, user) {
  return prisma.$transaction(async db => {
    await lockProjectFiles(db, projectId);
    const inputs = await projectInputs(db, projectId, user);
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
      select: runFields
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

