ALTER TABLE "projects"
  ADD COLUMN "preflight_profile" JSONB,
  ADD COLUMN "preflight_epoch" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "project_preflight_runs" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by" UUID NOT NULL,
  "engine_version" TEXT NOT NULL,
  "revision" TEXT NOT NULL,
  "profile" JSONB NOT NULL,
  "project_snapshot" JSONB NOT NULL,
  "material_keys" JSONB NOT NULL,
  "findings" JSONB NOT NULL,
  "summary" JSONB NOT NULL,
  "acknowledged_at" TIMESTAMP(3),
  "acknowledged_by" UUID,
  "acknowledgement" TEXT,
  UNIQUE ("tenant_id", "id"),
  FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "project_preflight_runs_tenant_id_project_id_created_at_idx"
  ON "project_preflight_runs"("tenant_id", "project_id", "created_at");

CREATE TABLE "project_preflight_files" (
  "tenant_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "file_id" UUID NOT NULL,
  "storage_object_id" UUID NOT NULL,
  "metadata" JSONB NOT NULL,
  "last_file_version" INTEGER NOT NULL,
  PRIMARY KEY ("tenant_id", "run_id", "file_id"),
  FOREIGN KEY ("tenant_id", "run_id") REFERENCES "project_preflight_runs"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id", "storage_object_id") REFERENCES "s3_objects"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "project_preflight_files_tenant_id_storage_object_id_idx"
  ON "project_preflight_files"("tenant_id", "storage_object_id");

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['project_preflight_runs', 'project_preflight_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO carpenters_tenant_app', table_name);
    END IF;
  END LOOP;
END $$;
