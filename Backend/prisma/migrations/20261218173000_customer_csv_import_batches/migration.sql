CREATE TABLE "customer_import_batches" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "digest" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "customer_import_batches_tenant_id_digest_key"
  ON "customer_import_batches" ("tenant_id", "digest");

ALTER TABLE "customer_import_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_import_batches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "customer_import_batches"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "customer_import_batches" TO carpenters_tenant_app;
  END IF;
END $$;
