CREATE TABLE "praxis_nesting_jobs" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "created_by" UUID REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "title" TEXT NOT NULL,
  "parts" JSONB NOT NULL DEFAULT '[]',
  "nesting" JSONB NOT NULL DEFAULT '[]',
  "settings" JSONB NOT NULL DEFAULT '[]',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "parts_revision" INTEGER NOT NULL DEFAULT 1,
  "nesting_parts_revision" INTEGER,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "praxis_nesting_jobs_tenant_id_updated_at_id_idx"
  ON "praxis_nesting_jobs" ("tenant_id", "updated_at" DESC, "id");

ALTER TABLE "praxis_nesting_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "praxis_nesting_jobs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "praxis_nesting_jobs"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "praxis_nesting_jobs" TO carpenters_tenant_app;
  END IF;
END $$;
