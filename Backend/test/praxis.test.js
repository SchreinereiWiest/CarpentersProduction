import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { calculateNesting } from "../../Engine/src/nesting/nestingAlgorythm.js";
import { countUnplacedParts } from "../../Engine/src/nesting/cutStatus.js";
import { authorizePraxisTicket, createPraxisService } from "../src/modules/praxis/praxis.service.js";
import { runWithTenant } from "../src/infrastructure/database/tenant-context.js";

const migrations = new URL("../prisma/migrations/", import.meta.url);
const hasPostgres = process.getuid?.() !== 0 &&
    ["initdb", "pg_ctl", "psql"].every(command => spawnSync(command, ["--version"]).status === 0);
const UUID = () => randomUUID();

test("Praxis speichert mehrere Vorgänge, erzwingt Revisionen und isoliert Mandanten in PostgreSQL", {
    skip: !hasPostgres
}, async context => {
    const temp = mkdtempSync(join(tmpdir(), "praxis-db-"));
    const directory = join(temp, "data");
    const log = join(temp, "postgres.log");
    const tenantA = UUID();
    const tenantB = UUID();
    const author = UUID();
    const firstId = UUID();
    const secondId = UUID();
    const previousUrl = process.env.DATABASE_URL;
    let started = false;
    let prisma;
    try {
        const initialized = spawnSync("initdb", ["-D", directory, "-A", "trust", "--no-locale", "--no-sync"], { encoding: "utf8", timeout: 10000 });
        assert.equal(initialized.status, 0, initialized.stderr);
        writeFileSync(join(directory, "postgresql.auto.conf"), `listen_addresses = ''\nunix_socket_directories = '${temp}'\n`);
        const startup = spawnSync("pg_ctl", ["-D", directory, "-l", log, "-w", "start"], { encoding: "utf8", timeout: 10000 });
        if (startup.status !== 0 && readFileSync(log, "utf8").includes("Operation not permitted")) {
            return context.skip("Die Sandbox erlaubt keine lokalen PostgreSQL-Sockets");
        }
        assert.equal(startup.status, 0, startup.stderr);
        started = true;

        const scripts = readdirSync(migrations).sort().filter(name => /^\d{14}_/.test(name))
            .map(name => readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8"));
        const fixture = `
            INSERT INTO tenants (id, name, slug) VALUES ('${tenantA}', 'Praxis A', 'praxis-a'), ('${tenantB}', 'Praxis B', 'praxis-b');
            INSERT INTO users (id, login, email, password_hash, updated_at)
            VALUES ('${author}', 'praxis-autor', 'praxis@example.test', 'fixture', now());
        `;
        const sql = join(temp, "setup.sql");
        writeFileSync(sql, [...scripts, fixture].join("\n"));
        const connection = ["-X", "--host", temp, "--dbname", "postgres", "-v", "ON_ERROR_STOP=1"];
        const setup = spawnSync("psql", [...connection, "--file", sql], { encoding: "utf8", timeout: 20000 });
        assert.equal(setup.status, 0, setup.stderr);

        process.env.DATABASE_URL = `postgresql://${encodeURIComponent(userInfo().username)}@localhost/postgres?host=${encodeURIComponent(temp)}`;
        prisma = (await import("../src/infrastructure/database/prisma.js")).default;
        const service = createPraxisService(prisma);
        const asA = fn => runWithTenant({ tenantId: tenantA }, fn);
        const asB = fn => runWithTenant({ tenantId: tenantB }, fn);
        const first = await asA(() => service.create({ id: firstId, title: "Werkbank" }, author));
        const second = await asA(() => service.create({ id: secondId, title: "Regal" }, author));
        assert.equal(first.revision, 1);
        assert.equal((await asA(() => service.create({ id: firstId, title: "Werkbank" }, author))).id, firstId);
        assert.deepEqual(new Set((await asA(() => service.list())).map(job => job.id)), new Set([firstId, secondId]));
        assert.deepEqual(await asB(() => service.list()), []);
        await assert.rejects(asB(() => service.get(firstId)), { statusCode: 404 });
        await assert.rejects(asB(() => service.remove(firstId, first.revision)), { statusCode: 404 });
        await assert.rejects(asB(() => service.update(firstId, { action: "rename", title: "Fremd", revision: first.revision })), { statusCode: 404 });

        const cut = (PID, MID, Anzahl) => ({ PID, MID, Anzahl, Plattentyp: "plate", Objektname: "Platte", L: 600, B: 300, T: 19, ELID: "AB1" });
        const parts = [cut("E1", "EICHE", 2), cut("W1", "WEISS", 1)];
        await assert.rejects(asA(() => service.update(firstId, {
            action: "parts", revision: first.revision, parts: [{ ...parts[0], L: 0 }]
        })), { statusCode: 400 });
        const listed = await asA(() => service.update(firstId, { action: "parts", revision: first.revision, parts }));
        assert.deepEqual(listed.parts.map(part => part.praxisPartNumber), [1, 2]);
        const settings = [{ remainingPlates: [{ X: 1400, Y: 1200 }], nestingMode: "2d" }];
        const planned = await asA(() => service.update(firstId, { action: "settings", revision: listed.revision, settings }));
        assert.deepEqual((await asA(() => service.get(firstId))).settings, settings);

        const materials = ["EICHE", "WEISS"].map(materialNumber => ({ materialNumber, width: 2800, height: 2070, thickness: 19 }));
        const nesting = calculateNesting(parts, settings, materials);
        assert.equal(countUnplacedParts(nesting), 0);
        const nested = await asA(() => service.update(firstId, {
            action: "nesting", revision: planned.revision, nesting, settings, calculated: true
        }));
        const ticket = { pid: "E1", instanceId: "0", praxisRevision: nested.revision };
        assert.equal(authorizePraxisTicket(nested, ticket), 1);
        await assert.rejects(asA(() => service.remove(firstId, planned.revision)), { statusCode: 409 });

        const writes = await asA(() => Promise.allSettled([
            service.update(firstId, { action: "cut", revision: nested.revision, partId: 0, sheetIndex: 0, finished: true }),
            service.update(firstId, { action: "rename", revision: nested.revision, title: "Werkbank neu" })
        ]));
        assert.equal(writes.filter(write => write.status === "fulfilled").length, 1);
        assert.equal(writes.find(write => write.status === "rejected").reason.statusCode, 409);

        let current = await asA(() => service.get(firstId));
        assert.throws(() => authorizePraxisTicket(current, ticket), { statusCode: 409 });
        current = await asA(() => service.update(firstId, { action: "cut", revision: current.revision, partId: 0, sheetIndex: 0, finished: true }));
        assert.equal(current.nesting[0].strips[0].plates[0].finished, true);
        current = await asA(() => service.update(firstId, { action: "parts", revision: current.revision, parts: [parts[1], parts[0], cut("E2", "EICHE", 1)] }));
        assert.deepEqual(current.parts.map(part => part.praxisPartNumber), [2, 1, 3]);
        assert.notEqual(current.partsRevision, current.nestingPartsRevision);
        assert.equal(current.nesting[0].strips[0].plates[0].finished, true);
        await assert.rejects(asA(() => service.update(firstId, {
            action: "cut", revision: current.revision, partId: 0, sheetIndex: 0, finished: false
        })), { statusCode: 409 });
        assert.throws(() => authorizePraxisTicket(current, { ...ticket, praxisRevision: current.revision }), { statusCode: 409 });

        await asA(() => service.remove(firstId, current.revision));
        assert.deepEqual((await asA(() => service.list())).map(job => job.id), [secondId]);
        assert.deepEqual((await asA(() => service.get(second.id))).nesting, []);
    } finally {
        await prisma?.$disconnect();
        if (previousUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previousUrl;
        if (started) spawnSync("pg_ctl", ["-D", directory, "-m", "immediate", "-w", "stop"], { timeout: 10000 });
        rmSync(temp, { recursive: true, force: true });
    }
});
