import express from "express";
import { authorizeProjectBody } from "../../middleware/resourceAuthorization.middleware.js";
import {
    bookProjectWork, confirmWorkDay, createWorkspaceProjectTime, editAbsence, editInterval, rangeValues, readWorkDays, reopenWorkDay, requiredDate, savePersonalSchedule,
    snapshotTransaction, timeEmployee, timeMutation
} from "./employee-time.service.js";
import { readWorkAccount, syncCompensatory, vacationAccount, writeAccountEntry } from "./work-account.js";
import { saveSnap, snapDay } from "./project-snap.service.js";
import { berlinDate } from "../../../../Engine/src/time-tracking/berlin.js";

const router = express.Router();
router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
});

export function timeHandler(operation) {
    return async (req, res) => {
        try {
            await operation(req, res);
        } catch (error) {
            const conflict = ["P2002", "P2034"].includes(error.code);
            if (!error.status && !conflict) console.error("Employee time request failed", error.code ?? error.name);
            res.status(error.status ?? (conflict ? 409 : 500)).json({
                message: error.status ? error.message
                    : conflict ? "Die Daten wurden zwischenzeitlich geändert. Bitte neu laden."
                        : "Die Arbeitszeitdaten konnten nicht verarbeitet werden."
            });
        }
    };
}

router.get("/days", timeHandler(async (req, res) => {
    const employee = await timeEmployee(req);
    const from = req.query.from ?? berlinDate(new Date());
    const range = rangeValues(from, req.query.to ?? from);
    const result = await snapshotTransaction(db => readWorkDays(db, employee.id, range));
    res.json({ employee, ...result });
}));

function mutate(path, method, operation, handler, { manager = false, created = false } = {}) {
    router[method](path, timeHandler(async (req, res) => {
        const { id } = await timeEmployee(req, { manager });
        const result = await timeMutation(req, id, operation, db => handler(db, req, id));
        res.status(created ? 201 : 200).json(result);
    }));
}

router.post("/projects", authorizeProjectBody("projectId", { optional: true }), timeHandler(async (req, res) => {
    const { id } = await timeEmployee(req);
    const result = await timeMutation(req, id, "project.create", db => createWorkspaceProjectTime(db, req, id));
    res.status(201).json(result);
}));

mutate("/intervals", "post", "interval.create", (db, req, id) => editInterval(db, req, id, "edit"), { created: true });
mutate("/intervals/start", "post", "interval.start", (db, req, id) => editInterval(db, req, id, "start"), { created: true });
mutate("/intervals/:id/stop", "post", "interval.stop", (db, req, id) => editInterval(db, req, id, "stop"));
mutate("/intervals/:id", "patch", "interval.update", (db, req, id) => editInterval(db, req, id, "edit"));
mutate("/intervals/:id", "delete", "interval.delete", (db, req, id) => editInterval(db, req, id, "delete"));
const changeAbsence = action => async (db, req, id) =>
    syncCompensatory(db, req, id, await editAbsence(db, req, id, action));

router.get("/account", timeHandler(async (req, res) => {
    const { id } = await timeEmployee(req);
    const range = rangeValues(req.query.from, req.query.to);
    const result = await snapshotTransaction(async db => {
        const { days } = await readWorkDays(db, id, range, { includeProjects: false });
        const account = await readWorkAccount(db, id, range, days);
        const year = Number(range.to.slice(0, 4));
        const vacation = await vacationAccount(db, id, year, `${year}-12-31`);
        return { ...account, days, vacation };
    });
    res.json(result);
}));

mutate("/account", "post", "account.create", writeAccountEntry, { created: true });
mutate("/account/:id/review", "post", "account.review", (db, req, id) => writeAccountEntry(db, req, id, true), { manager: true });
mutate("/absences", "post", "absence.create", changeAbsence("edit"), { created: true });
mutate("/absences/:id", "patch", "absence.update", changeAbsence("edit"));
mutate("/absences/:id", "delete", "absence.delete", changeAbsence("delete"));
mutate("/absences/:id/review", "post", "absence.review", changeAbsence("review"), { manager: true });
mutate("/schedule", "post", "schedule.create", savePersonalSchedule, { manager: true, created: true });
mutate("/days/:date/book-work", "post", "day.book-project-work", bookProjectWork);
mutate("/days/:date/confirm", "post", "day.confirm", confirmWorkDay);
mutate("/days/:date/reopen", "post", "day.reopen", reopenWorkDay);

router.get("/days/:date/snap", timeHandler(async (req, res) => {
    const { id } = await timeEmployee(req);
    const date = requiredDate(req.params.date);
    const result = await snapshotTransaction(db => snapDay(db, id, date, req.query));
    res.json(result);
}));
mutate("/days/:date/snap", "post", "project-snap", saveSnap);

export default router;
