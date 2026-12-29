import { CalendarValidationError, normalizeCalendarEvent } from "./calendar.validation.js";

const typeLabels = {
  project: "Projektzeitraum",
  measurement: "Aufmaß",
  planning: "Planung",
  manufacturing: "Fertigung",
  installation: "Montage",
  appointment: "Termin",
  "company-closed": "Betriebsfrei",
  holiday: "Feiertag"
};

export const calendarForbidden = message => {
  throw new CalendarValidationError(message, 403, "CALENDAR_FORBIDDEN");
};

async function assertProject(db, projectId) {
  if (!projectId) return null;
  const project = await db.project.findFirst({
    where: {
      id: projectId,
      deletedAt: null,
      status: { in: ["active", "inactive"] }
    },
    select: { id: true, title: true, status: true, startDate: true }
  });
  if (!project) {
    throw new CalendarValidationError("Das gewählte Projekt wurde nicht gefunden.", 404, "PROJECT_NOT_FOUND");
  }
  return project;
}

const responseTitle = (normalized, project) => {
  if (normalized.title) return normalized.title;
  if (project) {
    return normalized.type === "project"
      ? project.title
      : `${project.title} · ${typeLabels[normalized.type] ?? "Termin"}`;
  }
  throw new CalendarValidationError("Bitte gib einen Termintitel ein.");
};

export async function prepareCalendarEvent(db, actor, body, current) {
  if (current) {
    if (current.scope === "production" ? actor.role !== "admin" : current.ownerUserId !== actor.id) {
      calendarForbidden("Du darfst diesen Termin nicht ändern.");
    }
    await assertCalendarEventEditable(db, current.id);
  }
  const normalized = normalizeCalendarEvent(body ?? {}, current);
  if (normalized.scope === "production" && actor.role !== "admin") {
    calendarForbidden("Nur Administratoren dürfen die Produktionsplanung ändern.");
  }
  const project = await assertProject(db, normalized.projectId);
  return { ...normalized, title: responseTitle(normalized, project) };
}

export async function assertCalendarEventEditable(db, id) {
  const absence = await db.employeeAbsence.findFirst({ where: { calendarEventId: id }, select: { id: true } });
  if (absence) calendarForbidden("Diese Abwesenheit wird in der Arbeitszeiterfassung bearbeitet.");
}
