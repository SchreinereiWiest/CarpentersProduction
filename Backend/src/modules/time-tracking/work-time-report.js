import { createHash } from "node:crypto";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { berlinInstants, berlinLocal, calendarWeek, dateAtUtc } from "../../../../Engine/src/time-tracking/berlin.js";
import { rangeValues, readWorkDays, snapshotTransaction, timeEmployee, timeError } from "./employee-time.service.js";
import { readWorkAccount } from "./work-account.js";

const absenceLabels = {
    vacation: "Urlaub", sick: "Krankheit", compensatory: "Freizeitausgleich",
    other: "Abwesenheit", "company-closed": "Betriebsfrei", holiday: "Feiertag"
};
const warningLabels = {
    "daily-limit": "Mehr als 10 Std. Arbeit", "daily-average": "Mehr als 8 Std. Arbeit",
    "break-length": "Ruhepausen prüfen", "break-interruption": "Pausenunterbrechung prüfen",
    "rest-period": "Ruhezeit prüfen", "work-gap": "Ungeklärte Unterbrechung", "work-during-absence": "Arbeit während Abwesenheit",
    "open-interval": "Laufender Eintrag", "missing-work": "Ist-Zeit fehlt", "pause-outside-workday": "Pausenzeit prüfen"
};
const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" });
const weekdayFormat = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });
const timestampFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" });
const formatDay = date => dateFormat.format(dateAtUtc(date));
const clock = value => value ? berlinLocal(value).slice(11) : "–";
const endClock = (value, date) => value && berlinLocal(value).slice(0, 10) > date ? "24:00" : clock(value);
const zonedClock = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", timeZoneName: "short"
});
const isRepeatedTime = value => value && berlinInstants(berlinLocal(value)).length > 1;

function reportDay(day) {
    const status = day.status === "confirmed" ? "Bestätigt" : day.needsReconfirmation ? "Erneut prüfen"
        : day.blocking.includes("missing-work") ? "Aufzeichnung fehlt"
            : day.status === "free" ? "Frei" : day.status === "planned" ? "Geplant" : "Offen";
    const corrected = day.correctedAt ? `Korrigiert am ${timestampFormat.format(day.correctedAt)}` : null;
    const absences = day.absences.filter(item => item.status !== "rejected").map(item => ({
        kind: item.kind, status: item.status, startAt: item.startAt, endAt: item.endAt, allDay: item.allDay
    }));
    const intervals = day.intervals.map(({ kind, portion, startAt, endAt }) => ({
        kind, startAt: portion?.startAt ?? startAt, endAt: endAt ? portion?.endAt ?? endAt : null
    }));
    const notes = [...new Set([status, ...absences.map(item => absenceLabels[item.kind] +
        (item.status === "requested" ? " (beantragt)" : "")), corrected,
    ...[...day.blocking, ...day.review].map(item => warningLabels[item])].filter(Boolean))];
    return {
        date: day.date, startAt: day.startAt, endAt: day.endAt,
        breakMinutes: day.workRecorded || intervals.some(item => item.kind === "break") ? day.breakMinutes : null,
        netMinutes: day.workRecorded ? day.netMinutes : null,
        targetMinutes: day.targetMinutes, differenceMinutes: day.workRecorded ? day.differenceMinutes : null,
        absences, intervals, notes, status: day.status, revision: day.revision, correctedAt: day.correctedAt,
        needsReconfirmation: day.needsReconfirmation
    };
}

function totalsFor(days) {
    const names = ["netMinutes", "breakMinutes", "targetMinutes", "differenceMinutes"];
    return Object.fromEntries(names.map(field => {
        const observed = days.map(day => day[field]).filter(value => value != null);
        return [field, observed.length ? observed.reduce((sum, value) => sum + value, 0) : null];
    }));
}

export async function makeWorkTimeReport(req) {
    if (!req.query.userId) throw timeError("Bitte einen Mitarbeiter auswählen.");
    const employee = await timeEmployee(req, { manager: true });
    const range = rangeValues(req.query.from, req.query.to, 93);
    return snapshotTransaction(async db => {
        const { days } = await readWorkDays(db, employee.id, range, { includeProjects: false });
        const account = await readWorkAccount(db, employee.id, range, days);
        const dayRows = days.map(reportDay);
        const weekGroups = [];
        for (const row of dayRows) {
            const { year, week } = calendarWeek(row.date);
            if (weekGroups.at(-1)?.week !== week || weekGroups.at(-1)?.year !== year) weekGroups.push({ year, week, rows: [] });
            weekGroups.at(-1).rows.push(row);
        }
        for (const week of weekGroups) week.totals = totalsFor(week.rows);
        const missing = days.filter(day => day.blocking.includes("missing-work")).map(day => day.date);
        const pending = days.filter(day => day.needsReconfirmation ||
            (["review", "incomplete"].includes(day.status) && !day.blocking.includes("missing-work"))).map(day => day.date);
        const planned = days.filter(day => day.status === "planned").map(day => day.date);
        const open = dayRows.filter(day => day.notes.includes(warningLabels["break-length"])).map(day => day.date);
        const hadData = days.some(day => day.workRecorded || day.absences.length);
        const data = {
            reportPeriod: { from: range.from, to: range.to }, company: req.tenant.companyName ?? req.tenant.name,
            employee: { name: [employee.firstName, employee.lastName].filter(Boolean).join(" ") || employee.login },
            dayRows, weekGroups, totals: totalsFor(dayRows),
            coverage: { missing, pending, planned, open, incomplete: !hadData || Boolean(missing.length || pending.length || planned.length || open.length), hadData,
                corrected: dayRows.filter(day => day.correctedAt || day.needsReconfirmation).map(day => day.date) },
            account: {
                openingMinutes: account.openingMinutes, closingMinutes: account.closingMinutes, netMinutes: account.netMinutes,
                workedDifferenceMinutes: account.workedDifferenceMinutes, compensatoryMinutes: account.compensatoryMinutes,
                adjustmentMinutes: account.adjustmentMinutes
            }
        };
        const revision = createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 20);
        return { ...data, revision, generatedAt: new Date().toISOString() };
    });
}

const pageSize = [595.28, 841.89];
const margin = 35;
const col = [35, 100, 147, 195, 244, 289, 334, 383, 560];
const headers = ["Datum", "Beginn", "Ende", "Pausen", "Netto", "Soll", "Differenz", "Hinweis"];
const black = rgb(0.08, 0.08, 0.08);
const gray = rgb(0.43, 0.43, 0.43);
const rule = rgb(0.70, 0.70, 0.70);
const light = rgb(0.94, 0.94, 0.94);

function hours(value, signed = false) {
    if (value == null) return "–";
    const absolute = Math.abs(value);
    return `${value < 0 ? "-" : signed && value > 0 ? "+" : ""}${Math.floor(absolute / 60)}:${String(absolute % 60).padStart(2, "0")}`;
}

export async function renderWorkTimePdf(report) {
    const doc = await PDFDocument.create();
    doc.setTitle("Arbeitszeitnachweis");
    doc.setSubject(`${report.reportPeriod.from} bis ${report.reportPeriod.to}`);
    doc.setCreationDate(new Date(report.generatedAt));
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const charset = new Set(regular.getCharacterSet());
    const safeText = value => Array.from(String(value ?? "").replace(/\s+/gu, " ").trim())
        .map(char => charset.has(char.codePointAt(0)) ? char : "?").join("");
    const wrap = (value, width, font = regular, size = 9) => {
        const lines = [];
        let line = "";
        for (const word of safeText(value).split(" ")) {
            const combined = line ? `${line} ${word}` : word;
            if (font.widthOfTextAtSize(combined, size) <= width) { line = combined; continue; }
            if (line) lines.push(line);
            line = "";
            for (const character of word) {
                if (line && font.widthOfTextAtSize(line + character, size) > width) {
                    lines.push(line);
                    line = "";
                }
                line += character;
            }
        }
        if (line) lines.push(line);
        return lines.length ? lines : [""];
    };
    let page;
    let y;
    const text = (value, x, at, size = 9, font = regular, color = black) =>
        page.drawText(safeText(value), { x, y: at, size, font, color });
    const line = at => page.drawLine({ start: { x: margin, y: at }, end: { x: col.at(-1), y: at }, color: rule, thickness: 0.45 });
    const paragraph = (value, font = regular, size = 9) => {
        for (const item of wrap(value, col.at(-1) - margin, font, size)) {
            text(item, margin, y, size, font);
            y -= size + 4;
        }
    };
    const newPage = () => {
        page = doc.addPage(pageSize);
        y = 800;
        paragraph(report.company, bold, 11);
        paragraph("Arbeitszeitnachweis", bold, 19);
        paragraph(report.employee.name, bold, 11);
        paragraph(`${formatDay(report.reportPeriod.from)} bis ${formatDay(report.reportPeriod.to)} · Berlin`);
        paragraph(`Erstellt ${timestampFormat.format(new Date(report.generatedAt))} · Berichtsversion ${report.revision}`);
        if (report.coverage.incomplete) paragraph("Vorläufig / unvollständig", bold, 11);
        line(y - 2);
        y -= 18;
    };
    const rowHeight = row => Math.max(19, wrap(row.notes.join(" · "), col[8] - col[7] - 8).length * 11 + 8);
    const tableRow = (values, height, shaded = false) => {
        if (shaded) page.drawRectangle({ x: margin, y: y - height, width: col.at(-1) - margin, height, color: light });
        values.forEach((value, index) => {
            const font = shaded ? bold : regular;
            wrap(value, col[index + 1] - col[index] - 8, font).forEach((item, lineNumber) =>
                text(item, col[index] + 4, y - 12 - (11 * lineNumber), 9, font));
        });
        y -= height;
        line(y);
    };
    const summaryValues = (label, totals) => [label, "", "", hours(totals.breakMinutes), hours(totals.netMinutes),
        hours(totals.targetMinutes), hours(totals.differenceMinutes, true), ""];
    newPage();
    for (const week of report.weekGroups) {
        const height = 68 + week.rows.reduce((sum, row) => sum + rowHeight(row), 0);
        if (y - height < 55) newPage();
        paragraph(`KW ${week.week} / ${week.year}`, bold, 11);
        tableRow(headers, 21, true);
        for (const row of week.rows) {
            tableRow([weekdayFormat.format(dateAtUtc(row.date)), clock(row.startAt), endClock(row.endAt, row.date),
                hours(row.breakMinutes), hours(row.netMinutes), hours(row.targetMinutes),
                hours(row.differenceMinutes, true), row.notes.join(" · ")], rowHeight(row));
        }
        tableRow(summaryValues("KW-Summe", week.totals), 21, true);
        y -= 13;
    }
    if (y < 178) newPage();
    paragraph("Summe des Berichtszeitraums", bold, 11);
    tableRow(headers, 21, true);
    tableRow(summaryValues("Gesamt", report.totals), 21, true);
    y -= 13;
    paragraph("Die Differenzsumme umfasst Tage mit Ist-Aufzeichnung.");
    paragraph("Zeitkonto · bestätigte und bewertete Buchungen", bold, 11);
    paragraph(`Anfangssaldo ${hours(report.account.openingMinutes, true)} h · Endsaldo ${hours(report.account.closingMinutes, true)} h`);
    paragraph(`Bestätigte Nettozeit ${hours(report.account.netMinutes)} h · Ist-Differenz bestätigter Tage ${hours(report.account.workedDifferenceMinutes, true)} h`);
    paragraph(`Freizeitausgleich ${hours(-report.account.compensatoryMinutes)} h · Kontokorrekturen / Übertrag ${hours(report.account.adjustmentMinutes, true)} h`);
    if (report.coverage.missing.length) {
        newPage();
        paragraph("Fehlende Aufzeichnungen", bold, 11);
        paragraph(report.coverage.missing.map(formatDay).join(", "));
    }
    const detailDays = report.dayRows.filter(row => row.intervals.some(item => item.kind === "break") ||
        row.intervals.filter(item => item.kind === "work").length > 1 || row.correctedAt ||
        row.intervals.some(item => isRepeatedTime(item.startAt) || isRepeatedTime(item.endAt)));
    if (detailDays.length) {
        newPage();
        paragraph("Arbeitsintervalle, Pausen und Korrekturstand", bold, 11);
        for (const day of detailDays) {
            if (y < 115) newPage();
            paragraph(`${formatDay(day.date)} · Stand ${day.revision || "offen"}${day.correctedAt ? ` · ${timestampFormat.format(new Date(day.correctedAt))}` : ""}`, bold);
            for (const interval of day.intervals) {
                if (y < 64) {
                    newPage();
                    paragraph(`${formatDay(day.date)} · Fortsetzung`, bold);
                }
                const from = isRepeatedTime(interval.startAt) ? zonedClock.format(new Date(interval.startAt)) : clock(interval.startAt);
                const to = isRepeatedTime(interval.endAt) ? zonedClock.format(new Date(interval.endAt)) : endClock(interval.endAt, day.date);
                paragraph(`${interval.kind === "work" ? "Arbeit" : "Pause"} ${from} – ${to}`);
            }
            y -= 4;
        }
    }
    const pages = doc.getPages();
    for (const [index, item] of pages.entries()) {
        page = item;
        line(47);
        text(wrap(`${report.employee.name} · ${report.reportPeriod.from} bis ${report.reportPeriod.to}`, 425)[0], margin, 32, 8, regular, gray);
        text(`Seite ${index + 1} von ${pages.length}`, col.at(-1) - 70, 32, 8, regular, gray);
    }
    return Buffer.from(await doc.save());
}

export async function getWorkTimeReport(req, res) {
    res.set("Cache-Control", "private, no-store");
    res.json(await makeWorkTimeReport(req));
}

export async function downloadWorkTimeReport(req, res) {
    res.set("Cache-Control", "private, no-store");
    const report = await makeWorkTimeReport(req);
    if (req.query.revision && req.query.revision !== report.revision) {
        throw timeError("Der Arbeitszeitnachweis wurde geändert. Bitte die Vorschau neu laden.", 409);
    }
    const name = `Arbeitszeitnachweis_${report.reportPeriod.from.slice(0, 7)}_${report.employee.name.replace(/[^\p{L}\p{N}-]+/gu, "_").slice(0, 55)}.pdf`;
    res.attachment(name).type("application/pdf").send(await renderWorkTimePdf(report));
}
