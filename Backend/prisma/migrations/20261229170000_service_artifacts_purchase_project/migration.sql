-- AlterTable
ALTER TABLE "purchase_lists" ADD COLUMN     "project_id" UUID;

-- CreateTable
CREATE TABLE "service_artifacts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "token_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "service_grant_version" INTEGER NOT NULL,
    "token_grant_version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "bucket_name" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'reserved',
    "file_id" UUID,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_artifacts_tenant_id_expires_at_idx" ON "service_artifacts"("tenant_id", "expires_at");

-- CreateIndex
CREATE INDEX "service_artifacts_tenant_id_token_id_status_idx" ON "service_artifacts"("tenant_id", "token_id", "status");

-- CreateIndex
CREATE INDEX "purchase_lists_tenant_id_project_id_idx" ON "purchase_lists"("tenant_id", "project_id");

-- AddForeignKey
ALTER TABLE "service_artifacts" ADD CONSTRAINT "service_artifacts_tenant_id_token_id_fkey" FOREIGN KEY ("tenant_id", "token_id") REFERENCES "api_tokens"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_lists" ADD CONSTRAINT "purchase_lists_tenant_id_project_id_fkey"
  FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "service_artifacts"
  ADD CONSTRAINT "service_artifacts_status_check" CHECK ("status" IN ('reserved', 'staged', 'consumed', 'deduplicated')),
  ADD CONSTRAINT "service_artifacts_size_check" CHECK ("size" BETWEEN 1 AND 5242880),
  ADD CONSTRAINT "service_artifacts_digest_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "service_artifacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "service_artifacts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "service_artifacts"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "service_artifacts" TO carpenters_tenant_app;
  END IF;
END $$;
