import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const hasPostgres = process.getuid?.() !== 0 &&
  ["initdb", "pg_ctl", "psql"].every(command => spawnSync(command, ["--version"]).status === 0);
const migrations = new URL("../prisma/migrations/", import.meta.url);

test("Prüfsnapshots sind mandantengebunden und schützen archivierte Dateiversionen", {
  skip: hasPostgres ? false : "Lokales PostgreSQL mit unprivilegiertem Testbenutzer erforderlich"
}, testContext => {
  const temp = mkdtempSync(join(tmpdir(), "project-preflight-db-"));
  const db = join(temp, "data");
  const tenantA = "10000000-0000-4000-8000-000000000001";
  const tenantB = "20000000-0000-4000-8000-000000000001";
  const customerA = "10000000-0000-4000-8000-000000000002";
  const customerB = "20000000-0000-4000-8000-000000000002";
  const projectA = "10000000-0000-4000-8000-000000000003";
  const projectB = "20000000-0000-4000-8000-000000000003";
  const objectA = "10000000-0000-4000-8000-000000000004";
  const objectB = "20000000-0000-4000-8000-000000000004";
  const runA = "10000000-0000-4000-8000-000000000005";
  const runB = "20000000-0000-4000-8000-000000000005";
  const actor = "10000000-0000-4000-8000-000000000006";
  const fixture = `
    INSERT INTO tenants (id, name, slug) VALUES ('${tenantA}', 'Preflight A', 'preflight-a'), ('${tenantB}', 'Preflight B', 'preflight-b');
    INSERT INTO customers (id, tenant_id, updated_at) VALUES ('${customerA}', '${tenantA}', now()), ('${customerB}', '${tenantB}', now());
    INSERT INTO projects (id, customer_id, tenant_id, title, updated_at) VALUES
      ('${projectA}', '${customerA}', '${tenantA}', 'A', now()), ('${projectB}', '${customerB}', '${tenantB}', 'B', now());
    INSERT INTO s3_objects (id, tenant_id, provider, bucket_name, object_key) VALUES
      ('${objectA}', '${tenantA}', 'test', 'test', 'a'), ('${objectB}', '${tenantB}', 'test', 'test', 'b');
    INSERT INTO project_preflight_runs (id, tenant_id, project_id, created_by, engine_version, revision, profile, project_snapshot, material_keys, findings, summary)
    VALUES ('${runA}', '${tenantA}', '${projectA}', '${actor}', '1', 'A', '{}', '{}', '[]', '[]', '{}'),
           ('${runB}', '${tenantB}', '${projectB}', '${actor}', '1', 'B', '{}', '{}', '[]', '[]', '{}');
    INSERT INTO project_preflight_files (tenant_id, run_id, file_id, storage_object_id, metadata, last_file_version)
      VALUES ('${tenantA}', '${runA}', gen_random_uuid(), '${objectA}', '{}', 1),
             ('${tenantB}', '${runB}', gen_random_uuid(), '${objectB}', '{}', 1);
  `;
  const rlsSetup = [
    "SET ROLE carpenters_tenant_app;",
    `SELECT set_config('app.tenant_id', '${tenantA}', false);`
  ];
  const checks = `
    DO $check$ BEGIN
      IF (SELECT count(*) FROM project_preflight_runs) <> 1 OR (SELECT count(*) FROM project_preflight_files) <> 1 THEN
        RAISE EXCEPTION 'RLS-Zugriff unter % (Mandant %) liefert % Läufe und % Dateien',
          current_user, current_setting('app.tenant_id', true), (SELECT count(*) FROM project_preflight_runs),
          (SELECT count(*) FROM project_preflight_files);
      END IF;
      DELETE FROM project_preflight_runs WHERE id = '${runB}';
      IF FOUND THEN RAISE EXCEPTION 'Fremder Prüflauf konnte gelöscht werden'; END IF;
      BEGIN
        INSERT INTO project_preflight_files (tenant_id, run_id, file_id, storage_object_id, metadata, last_file_version)
          VALUES ('${tenantA}', '${runA}', gen_random_uuid(), '${objectB}', '{}', 1);
        RAISE EXCEPTION 'Fremdes Speicherobjekt konnte verknüpft werden';
      EXCEPTION WHEN foreign_key_violation THEN NULL;
      END;
      BEGIN
        DELETE FROM s3_objects WHERE id = '${objectA}';
        RAISE EXCEPTION 'Geschützte Dateiversion konnte gelöscht werden';
      EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN NULL;
      END;
      DELETE FROM project_preflight_runs WHERE id = '${runA}';
      IF EXISTS (SELECT 1 FROM project_preflight_files) THEN RAISE EXCEPTION 'Snapshot-Referenzen blieben erhalten'; END IF;
      DELETE FROM s3_objects WHERE id = '${objectA}';
      IF NOT FOUND THEN RAISE EXCEPTION 'Dateiversion konnte nicht freigegeben werden'; END IF;
    END $check$;
  `;
  const config = join(db, "postgresql.auto.conf");
  const connection = ["-X", "--host", temp, "--dbname", "postgres", "-v", "ON_ERROR_STOP=1"];
  let started = false;
  try {
    const initialized = spawnSync("initdb", ["-D", db, "-A", "trust", "--no-locale", "--no-sync"], { encoding: "utf8", timeout: 10000 });
    assert.equal(initialized.status, 0, initialized.stderr);
    writeFileSync(config, `listen_addresses = ''\nunix_socket_directories = '${temp}'\n`);
    const log = join(temp, "postgres.log");
    const startup = spawnSync("pg_ctl", ["-D", db, "-l", log, "-w", "start"], { encoding: "utf8", timeout: 10000 });
    if (startup.status !== 0 && readFileSync(log, "utf8").includes("Operation not permitted")) {
      return testContext.skip("Die Sandbox erlaubt keine lokalen PostgreSQL-Sockets");
    }
    assert.equal(startup.status, 0, startup.stderr);
    started = true;
    const scripts = readdirSync(migrations).sort().filter(name => /^\d{14}_/.test(name))
      .map(name => readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8"));
    const script = join(temp, "preflight.sql");
    writeFileSync(script, [...scripts, fixture, ...rlsSetup, checks, ""].join("\n"));
    const result = spawnSync("psql", [...connection, "--file", script], { encoding: "utf8", timeout: 15000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  } finally {
    if (started) spawnSync("pg_ctl", ["-D", db, "-m", "immediate", "-w", "stop"], { timeout: 10000 });
    rmSync(temp, { recursive: true, force: true });
  }
});
