ALTER TABLE "suppliers" ADD COLUMN "shop_domains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "shop_articles" ADD COLUMN "web_source_url" TEXT,
  ADD COLUMN "web_last_checked_at" TIMESTAMP(3);

CREATE TABLE "shop_article_attachments" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "shop_article_id" UUID NOT NULL,
  "file_id" UUID,
  "supplier_id" UUID,
  "display_name" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "source_url" TEXT,
  "source_domain" TEXT,
  "checksum" TEXT,
  "dedupe_key" TEXT NOT NULL,
  "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shop_article_attachments_tenant_id_shop_article_id_fkey"
    FOREIGN KEY ("tenant_id", "shop_article_id") REFERENCES "shop_articles" ("tenant_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shop_article_attachments_tenant_id_file_id_fkey"
    FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files" ("tenant_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "shop_article_attachments_tenant_id_id_key"
  ON "shop_article_attachments" ("tenant_id", "id");
CREATE UNIQUE INDEX "shop_article_attachments_dedupe_key"
  ON "shop_article_attachments" ("tenant_id", "shop_article_id", "dedupe_key");
CREATE UNIQUE INDEX "shop_article_attachments_tenant_id_file_id_key"
  ON "shop_article_attachments" ("tenant_id", "file_id");

ALTER TABLE "shop_article_attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shop_article_attachments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shop_article_attachments"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "shop_article_attachments" TO carpenters_tenant_app;
  END IF;
END $$;
