import { addDays, berlinMidnight } from "../../../../Engine/src/time-tracking/berlin.js";
import { berlinToday, listTasks, taskDetails } from "./tasks.js";
import { customerDetails, listCommunications, listCustomers, communicationDetails } from "./crm.js";
import { listProjects, projectDetails, projectProcurement } from "./projects.js";
import { listCalendar } from "./calendar.js";
import { dispatchMutation } from "./mutations.js";
import { documentReads } from "./documents.js";
import { employeeTimeReads } from "./employee-time.js";
import { financeReads } from "./finance.js";
import { shopReads } from "./shop.js";
import { ServiceError } from "./input.js";

async function briefing(db, context, args) {
  const date = args.date ?? berlinToday();
  const from = berlinMidnight(date);
  const to = berlinMidnight(addDays(date, 1));
  const result = { date, timeZone: "Europe/Berlin", from, to, generatedAt: new Date() };
  if (context.can("tasks.today")) result.tasks = await listTasks(db, context, { limit: 10, view: "accessible" }, { date });
  result.calendar = {};
  for (const view of ["own", "company", "production"]) {
    if (context.can(`calendar.read.${view}`)) {
      result.calendar[view] = await listCalendar(db, context, { from, to, limit: 10 }, view);
    }
  }
  const projects = [...(result.tasks?.items ?? []), ...Object.values(result.calendar).flatMap(events => events.items)];
  if (context.can("projects.list")) {
    const ids = [...new Set(projects.map(row => row.projectId).filter(Boolean))].slice(0, 10);
    result.projects = await listProjects(db, context, { ids, limit: 10 });
  }
  return result;
}

const read = {
  ...documentReads, ...employeeTimeReads, ...financeReads, ...shopReads,
  "tasks.list": listTasks,
  "tasks.search": listTasks,
  "tasks.today": (db, ctx, args) => listTasks(db, ctx, { ...args, view: "accessible" }, { date: args.date ?? berlinToday() }),
  "tasks.read.team": (db, ctx, args) => listTasks(db, ctx, args, { team: true }),
  "tasks.read": taskDetails,
  "integration.daily_briefing": briefing,
  "customers.list.basic": listCustomers,
  "customers.search.basic": listCustomers,
  "customers.read.basic": (db, _ctx, args) => customerDetails(db, args, false),
  "customers.read.personal": (db, _ctx, args) => customerDetails(db, args, true),
  "crm.communications.list": listCommunications,
  "crm.communications.read": communicationDetails,
  "projects.list": listProjects,
  "projects.search": listProjects,
  "projects.read": projectDetails,
  "projects.read.procurement": projectProcurement,
  "calendar.read.own": (db, ctx, args) => listCalendar(db, ctx, args, "own"),
  "calendar.read.company": (db, ctx, args) => listCalendar(db, ctx, args, "company"),
  "calendar.read.production": (db, ctx, args) => listCalendar(db, ctx, args, "production")
};

export function dispatchBusinessOperation(db, context, operation, args) {
  if (Object.hasOwn(read, operation)) return read[operation](db, context, args);
  if (operation.startsWith("integration.mutation.")) return dispatchMutation(db, context, operation, args);
  throw new ServiceError(404, "OPERATION_NOT_FOUND");
}
