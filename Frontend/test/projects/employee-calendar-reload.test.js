import { beforeEach, describe, expect, it, vi } from "vitest";

const cacheMocks = vi.hoisted(() => ({
    getGlobalFile: vi.fn(),
    axiosGet: vi.fn()
}));

vi.mock("axios", () => ({ default: { get: cacheMocks.axiosGet } }));

vi.mock("../../src/shared/cache/global-cache.js", () => ({
    getGlobalFile: cacheMocks.getGlobalFile
}));

vi.mock("../../src/shared/api/file-api.js", () => ({
    downloadFile: vi.fn()
}));

import { createWeek } from "../../src/features/employees/calendar/createCalendar.js";
import { loadWeek } from "../../src/features/employees/calendar/loadCalendar.js";
import { DEFAULT_COMPANY_SETTINGS } from "../../src/shared/settings/company-settings.js";

const calendar = () => ({
    weekOffset: 0,
    today: "2026-10-20",
    days: [
        { id: 0, label: "Montag" },
        { id: 1, label: "Dienstag" },
        { id: 2, label: "Mittwoch" },
        { id: 3, label: "Donnerstag" },
        { id: 4, label: "Freitag" }
    ],
    blocks: [{ id: 0, start: "07:00", end: "12:00", duration: 300 }],
    companySettings: {
        ...DEFAULT_COMPANY_SETTINGS,
        workWeek: DEFAULT_COMPANY_SETTINGS.workWeek.map(day => ({ ...day, end: "12:00", breaks: [] }))
    }
});

describe("Mitarbeiterkalender beim Neuladen", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 9, 20, 12));
        cacheMocks.axiosGet.mockResolvedValue({ data: { events: [] } });
    });

    it("erzeugt lokale Wochentage ohne UTC-Verschiebung", () => {
        const week = createWeek(calendar(), 0);

        expect(week.map(day => day.date)).toEqual([
            "2026-10-19",
            "2026-10-20",
            "2026-10-21",
            "2026-10-22",
            "2026-10-23"
        ]);
    });

    it("lädt bisher unter Sonntag gespeicherte Wochen und korrigiert ihre Datumswerte", async () => {
        const storedWeek = createWeek(calendar(), 0).map((day, index) => ({
            ...day,
            date: `2026-10-${String(18 + index).padStart(2, "0")}`,
            blocks: day.blocks.map(block => ({
                ...block,
                slots: block.slots.map(slot => ({
                    ...slot,
                    date: `2026-10-${String(18 + index).padStart(2, "0")}`
                }))
            }))
        }));
        storedWeek[0].blocks[0].slots = [{
            id: "entry-1",
            free: false,
            date: "2026-10-18",
            duration: 60
        }];

        cacheMocks.getGlobalFile
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(storedWeek);

        const result = await loadWeek({ id: "user-1" }, calendar(), 0);

        expect(cacheMocks.getGlobalFile).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ file: "weekData:user-1:2026-10-19" })
        );
        expect(cacheMocks.getGlobalFile).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ file: "weekData:user-1:2026-10-18" })
        );
        expect(result.weekData[0].date).toBe("2026-10-19");
        expect(result.weekData[0].blocks[0].slots[0]).toEqual(
            expect.objectContaining({ id: "entry-1", date: "2026-10-19" })
        );
    });
    it("behält gespeicherte Blöcke nach einer Änderung der Sollzeiten", async () => {
        const original = calendar();
        const saved = createWeek(original, 0);
        const changed = calendar();
        changed.companySettings.workWeek = changed.companySettings.workWeek.map(day => ({
            ...day, start: "08:00", breaks: [{ start: "10:00", end: "10:15" }]
        }));
        saved[0].blocks[0].slots = [{ id: "historisch", free: false, duration: 30 }];
        cacheMocks.getGlobalFile.mockResolvedValueOnce(saved);

        const result = await loadWeek({ id: "user-1" }, changed, 0);

        expect(result.weekData[0].blocks[0]).toMatchObject({
            start: "07:00", end: "12:00", slots: [{ id: "historisch", date: "2026-10-19" }]
        });
    });

});
