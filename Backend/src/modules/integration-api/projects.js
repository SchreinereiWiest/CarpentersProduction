import { GetObjectCommand } from "@aws-sdk/client-s3";
import { s3Upload } from "../../infrastructure/storage/s3.js";
import { projectAccessWhere } from "../../middleware/resourceAuthorization.middleware.js";
import { newProjectData, updateProjectStage } from "../projects/project.logic.js";
import { lockProjectFiles } from "../projects/project-file-versions.js";
import { updateProjectRecord } from "../projects/project.service.js";
import { projectPreflightSummary } from "../projects/preflight/service.js";
import { checkVersion, requireProjectCustomer, target } from "./crm.js";
import { compact, hasFeature, invalidInput, missingResource, mutationConflict, pageRows } from "./input.js";
import { listTasks } from "./tasks.js";

const select = {
  id: true, title: true, projectNumber: true, status: true, startDate: true, installationDate: true,
  completionDate: true, updatedAt: true
};
const href = id => `/Projects/${id}`;
const dto = ({ updatedAt, ...row }) => ({ ...row, title: row.title.slice(0, 200), version: updatedAt, href: href(row.id) });
const whereProject = context => ({ deletedAt: null, ...projectAccessWhere(context.actor) });

export async function listProjects(db, context, args) {
  const where = { AND: [whereProject(context)] };
  if (args.status) where.AND.push({ status: args.status });
  if (args.search) {
    const contains = { contains: args.search.trim(), mode: "insensitive" };
    where.AND.push({ OR: [{ title: contains }, { projectNumber: contains }] });
  }
  if (args.ids) where.AND.push({ id: { in: args.ids } });
  const { rows, nextCursor } = await pageRows(db.project, where, select, args,
    [{ updatedAt: "desc" }, { id: "asc" }]);
  return { items: rows.map(dto), nextCursor };
}

export async function projectDetails(db, context, args) {
  const project = await db.project.findFirst({
    where: { AND: [whereProject(context), { id: args.id }] }, select: { ...select, customerId: true }
  });
  if (!project) missingResource();
  const { customerId, ...data } = project;
  const phaseEnabled = hasFeature(context, "business-management") && context.actor.role !== "user";
  const detail = dto(data);
  if (context.can("customers.read.basic")) detail.customerId = customerId;
  if (phaseEnabled) {
    const stage = await db.managementProjectStage.findFirst({
      where: { projectId: project.id }, select: { stageId: true, updatedAt: true }
    });
    const schedule = await db.managementProjectSchedule.findFirst({
      where: { projectId: project.id }, select: { plannedStart: true, plannedEnd: true, updatedAt: true }
    });
    detail.phase = stage;
    detail.schedule = schedule;
  }
  const documents = await db.file.findMany({
    where: { projectId: project.id, deletedAt: null, fileName: { in: ["list.json", "nesting.json"] } },
    orderBy: [{ serverVersion: "desc" }, { id: "asc" }], take: 12,
    select: { fileName: true, serverVersion: true, updatedAt: true }
  });
  for (const [fileName, field] of [["list.json", "partsList"], ["nesting.json", "nesting"]]) {
    const file = documents.find(row => row.fileName === fileName);
    detail[field] = file ? { version: file.serverVersion, updatedAt: file.updatedAt } : null;
  }
  detail.preflight = await projectPreflightSummary(db, project.id, context.actor);
  if (context.can("projects.read.procurement")) detail.procurement = await procurementSummary(db, context, project.id);
  if (context.can("tasks.list")) detail.tasks = await listTasks(db, context, { limit: 10, view: "accessible" }, { linkedProject: project.id });
  return { project: detail };
}

const maxProcurementBytes = 256 * 1024;
async function procurementSummary(db, context, projectId) {
  const file = await db.file.findFirst({
    where: { projectId, deletedAt: null, fileName: "procurement.json", OR: [{ status: "complete" }, { status: null }] },
    orderBy: [{ serverVersion: "desc" }, { id: "asc" }],
    select: { fileSize: true, serverVersion: true, updatedAt: true, storageObject: { select: { bucketName: true, objectKey: true } } }
  });
  if (!file) return { status: "missing" };
  const version = { version: file.serverVersion, updatedAt: file.updatedAt };
  if (file.fileSize > maxProcurementBytes) return { status: "unavailable", ...version };
  try {
    const signal = AbortSignal.any([context.signal, AbortSignal.timeout(1000)]);
    const response = await s3Upload.send(new GetObjectCommand({
      Bucket: file.storageObject.bucketName, Key: file.storageObject.objectKey
    }), { abortSignal: signal });
    const chunks = [];
    let size = 0;
    for await (const chunk of response.Body) {
      size += chunk.length;
      if (size > maxProcurementBytes) return { status: "unavailable", ...version };
      chunks.push(chunk);
    }
    const { items } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!Array.isArray(items)) return { status: "unavailable", ...version };
    return { status: "available", items: items.length, open: items.filter(item => !item?.purchasedAt).length, ...version };
  } catch {
    return { status: "unavailable", ...version };
  }
}

export async function projectProcurement(db, context, args) {
  if (!hasFeature(context, "work-preparation") || !await db.project.findFirst({
    where: { AND: [whereProject(context), { id: args.id }] }, select: { id: true }
  })) missingResource();
  return { procurement: await procurementSummary(db, context, args.id) };
}

export async function planProject(db, context, operation, args, { executing }) {
  const body = compact({ title: args.title?.trim(), description: args.description, customerId: args.customerId });
  const result = id => ({ id, href: href(id) });
  const targets = [];
  if (args.customerId) targets.push(target("customer", await requireProjectCustomer(db, context, args.customerId)));
  if (operation === "projects.create") {
    return { targets, before: {}, after: { ...body, status: "inactive" },
      apply: async () => result((await db.project.create({ data: newProjectData(body, context.actor.id), select: { id: true } })).id) };
  }

  if (executing) await lockProjectFiles(db, args.id);
  const project = await db.project.findFirst({
    where: { AND: [whereProject(context), { id: args.id }] },
    select: { id: true, title: true, description: true, customerId: true, status: true, updatedAt: true,
      installationDate: true, managementStage: { select: { id: true, updatedAt: true, stageId: true, position: true } } }
  });
  checkVersion(project, args.expectedVersion);
  // A finished or released phase can only be moved by the established human workflow.
  if (project.status !== "inactive" || (project.managementStage && !["inbox", "planning"].includes(project.managementStage.stageId))) {
    mutationConflict("PROJECT_PHASE_PROTECTED");
  }
  const stage = project.managementStage;
  targets.push(target("project", project));
  if (stage) targets.push(target("phase", stage));
  if (args.stageId && (!hasFeature(context, "business-management") || context.actor.role === "user")) missingResource();
  const installationDate = args.installationDate === undefined ? undefined : args.installationDate ? new Date(`${args.installationDate}T00:00:00Z`) : null;
  const after = compact({ ...body, installationDate, stageId: args.stageId });
  if (!Object.keys(after).length) invalidInput();
  const previous = { ...project, stageId: stage?.stageId ?? "inbox" };
  return {
    targets, before: Object.fromEntries(Object.keys(after).map(field => [field, previous[field]])), after,
    apply: async () => {
      await updateProjectRecord(db, project.id, body, { expectedVersion: project.updatedAt, installationDate });
      if (args.stageId) await updateProjectStage(db, project.id, args.stageId, stage?.position ?? 0);
      return result(project.id);
    }
  };
}
