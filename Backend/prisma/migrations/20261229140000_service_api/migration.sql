-- CreateEnum
CREATE TYPE "ServiceAccountMode" AS ENUM ('machine', 'delegated');

-- CreateTable
CREATE TABLE "service_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "purpose" VARCHAR(300) NOT NULL,
    "mode" "ServiceAccountMode" NOT NULL,
    "audience" VARCHAR(100) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "grant_version" INTEGER NOT NULL DEFAULT 1,
    "issuer" VARCHAR(100),
    "public_key" TEXT,
    "key_id" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_tokens" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "service_account_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "prefix" VARCHAR(12) NOT NULL,
    "verifier" CHAR(64) NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "grant_version" INTEGER NOT NULL DEFAULT 1,
    "requests_per_minute" INTEGER NOT NULL,
    "window_started_at" TIMESTAMP(3),
    "window_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "rotated_at" TIMESTAMP(3),
    "rotated_from_id" UUID,
    "last_used_at" TIMESTAMP(3),
    "last_verified_at" TIMESTAMP(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_identity_bindings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "service_account_id" UUID NOT NULL,
    "subject" VARCHAR(100) NOT NULL,
    "member_user_id" UUID NOT NULL,
    "verified_by" UUID NOT NULL,
    "verified_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "external_identity_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_delegation_nonces" (
    "tenant_id" UUID NOT NULL,
    "token_id" UUID NOT NULL,
    "nonce" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_delegation_nonces_pkey" PRIMARY KEY ("tenant_id","token_id","nonce")
);

-- CreateTable
CREATE TABLE "service_cancelled_runs" (
    "tenant_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_cancelled_runs_pkey" PRIMARY KEY ("tenant_id","binding_id","run_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_accounts_tenant_id_id_key" ON "service_accounts"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "api_tokens_tenant_id_service_account_id_created_at_idx" ON "api_tokens"("tenant_id", "service_account_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "api_tokens_tenant_id_id_key" ON "api_tokens"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "external_identity_bindings_tenant_id_id_key" ON "external_identity_bindings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "external_identity_bindings_tenant_id_service_account_id_sub_key" ON "external_identity_bindings"("tenant_id", "service_account_id", "subject");

-- CreateIndex
CREATE INDEX "service_delegation_nonces_tenant_id_token_id_expires_at_idx" ON "service_delegation_nonces"("tenant_id", "token_id", "expires_at");

-- CreateIndex
CREATE INDEX "service_cancelled_runs_tenant_id_binding_id_expires_at_idx" ON "service_cancelled_runs"("tenant_id", "binding_id", "expires_at");

-- AddForeignKey
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_tenant_id_service_account_id_fkey" FOREIGN KEY ("tenant_id", "service_account_id") REFERENCES "service_accounts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_identity_bindings" ADD CONSTRAINT "external_identity_bindings_tenant_id_service_account_id_fkey" FOREIGN KEY ("tenant_id", "service_account_id") REFERENCES "service_accounts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_identity_bindings" ADD CONSTRAINT "external_identity_bindings_tenant_id_member_user_id_fkey" FOREIGN KEY ("tenant_id", "member_user_id") REFERENCES "tenant_memberships"("tenant_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_delegation_nonces" ADD CONSTRAINT "service_delegation_nonces_tenant_id_token_id_fkey" FOREIGN KEY ("tenant_id", "token_id") REFERENCES "api_tokens"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_cancelled_runs" ADD CONSTRAINT "service_cancelled_runs_tenant_id_binding_id_fkey" FOREIGN KEY ("tenant_id", "binding_id") REFERENCES "external_identity_bindings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "api_tokens"
  ADD CONSTRAINT "api_tokens_rate_range" CHECK ("requests_per_minute" BETWEEN 1 AND 120);

CREATE INDEX "audit_logs_integration_cursor_idx" ON "audit_logs" ("tenant_id", "created_at" DESC, "id" DESC)
  WHERE "action" IN ('integration.access', 'integration.admin');

DO $$
DECLARE
  relation_name TEXT;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'service_accounts', 'api_tokens', 'external_identity_bindings',
    'service_delegation_nonces', 'service_cancelled_runs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', relation_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO carpenters_tenant_app', relation_name);
    END IF;
  END LOOP;
END $$;
