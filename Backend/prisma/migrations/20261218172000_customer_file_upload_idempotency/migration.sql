ALTER TABLE "files" ADD COLUMN "upload_request_id" UUID;

CREATE UNIQUE INDEX "files_tenant_id_upload_request_id_key"
  ON "files" ("tenant_id", "upload_request_id");
