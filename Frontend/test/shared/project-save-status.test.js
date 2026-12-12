import { expect, it } from "vitest";

import { awaitProjectSaves } from "../../src/shared/cache/project-save-status.js";

it("reports a synchronization failure after all started writes settle", async () => {
    let finish;
    const syncPromise = new Promise(resolve => { finish = resolve; });
    const failure = new Error("Write failed");
    const save = awaitProjectSaves([
        Promise.resolve({ status: "pending", syncPromise }),
        Promise.resolve({ status: "pending", syncPromise: Promise.resolve({ status: "error", error: failure }) })
    ]);
    let settled = false;
    void save.catch(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish({ status: "synced" });
    await expect(save).rejects.toBe(failure);
});

it("reports offline writes as local and synchronized writes as saved", async () => {
    await expect(awaitProjectSaves([
        Promise.resolve({ status: "pending", offline: true }),
        Promise.resolve({ status: "pending", syncPromise: Promise.resolve({ status: "synced" }) })
    ])).resolves.toEqual({ status: "local" });
    await expect(awaitProjectSaves([
        Promise.resolve({ status: "pending", syncPromise: Promise.resolve({ status: "synced" }) })
    ])).resolves.toEqual({ status: "saved" });
});
