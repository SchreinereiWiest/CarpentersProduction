CREATE TABLE "paperless_customer_uploads" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "customer_id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "project_id" UUID,
  "actor_id" UUID,
  "file_name" TEXT NOT NULL,
  "checksum" TEXT NOT NULL,
  "integration_url" TEXT NOT NULL,
  "task_id" UUID,
  "remote_document_id" INTEGER,
  "document_id" UUID,
  "status" TEXT NOT NULL DEFAULT 'submitting',
  "error" TEXT,
  "next_attempt_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "paperless_customer_uploads_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "paperless_customer_uploads_tenant_id_customer_id_fkey"
    FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers" ("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "paperless_customer_uploads_actor_id_fkey"
    FOREIGN KEY ("actor_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "paperless_customer_uploads_tenant_id_request_id_key"
  ON "paperless_customer_uploads" ("tenant_id", "request_id");
CREATE UNIQUE INDEX "paperless_customer_uploads_active_checksum_key"
  ON "paperless_customer_uploads" ("tenant_id", "customer_id", "checksum")
  WHERE status IN ('submitting', 'submission_unknown', 'processing', 'assignment_pending');
CREATE INDEX "paperless_customer_uploads_tenant_id_customer_id_created_at_idx"
  ON "paperless_customer_uploads" ("tenant_id", "customer_id", "created_at");
CREATE INDEX "paperless_customer_uploads_tenant_id_status_next_attempt_at_idx"
  ON "paperless_customer_uploads" ("tenant_id", "status", "next_attempt_at");

ALTER TABLE "paperless_customer_uploads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "paperless_customer_uploads" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "paperless_customer_uploads"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "paperless_customer_uploads" TO carpenters_tenant_app;
  END IF;
END $$;
