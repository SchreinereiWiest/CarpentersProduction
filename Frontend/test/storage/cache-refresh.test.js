import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    refreshProjects: vi.fn(),
    syncProjects: vi.fn()
}));

vi.mock("../../src/shared/cache/project-cache.js", () => ({
    refreshCachedProjectFiles: mocks.refreshProjects,
    syncPendingProjectFiles: mocks.syncProjects
}));
vi.mock("../../src/shared/cache/global-cache.js", () => ({
    refreshCachedGlobalFiles: vi.fn().mockResolvedValue({}),
    syncPendingGlobalFiles: vi.fn().mockResolvedValue({})
}));
vi.mock("../../src/shared/cache/project-asset-cache.js", () => ({
    refreshCachedProjectAssets: vi.fn().mockResolvedValue({})
}));

import { refreshActiveS3Caches } from "../../src/shared/cache/cache-refresh.js";

it("holt eine gemeldete Änderung nach, während der Upload weiterläuft", async () => {
    let finishUpload;
    mocks.syncProjects.mockImplementation(() => new Promise(resolve => { finishUpload = resolve; }));
    let finishFirstRefresh;
    mocks.refreshProjects
        .mockImplementationOnce(() => new Promise(resolve => { finishFirstRefresh = resolve; }))
        .mockResolvedValueOnce({});

    const first = refreshActiveS3Caches();
    const followUp = refreshActiveS3Caches({ afterCurrent: true });
    expect(mocks.refreshProjects).toHaveBeenCalledOnce();
    finishFirstRefresh({});

    await first;
    await followUp;
    expect(mocks.refreshProjects).toHaveBeenCalledTimes(2);
    expect(mocks.syncProjects).toHaveBeenCalledOnce();
    finishUpload({});
});
