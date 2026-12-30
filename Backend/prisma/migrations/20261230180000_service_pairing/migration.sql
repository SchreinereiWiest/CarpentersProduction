BEGIN;

-- AlterTable
ALTER TABLE "api_tokens" ADD COLUMN     "pairing_id" UUID,
ADD COLUMN     "peer_fingerprint" CHAR(64);

-- CreateTable
CREATE TABLE "service_pairings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "target" VARCHAR(16) NOT NULL,
    "instance_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "purpose" VARCHAR(300) NOT NULL,
    "audience" VARCHAR(100) NOT NULL,
    "mode" "ServiceAccountMode" NOT NULL,
    "scopes" TEXT[],
    "status" VARCHAR(16) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "exchange_deadline" TIMESTAMP(3) NOT NULL,
    "challenge" VARCHAR(64) NOT NULL,
    "code_verifier" CHAR(64),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "client_fingerprint" CHAR(64),
    "proof_key" TEXT,
    "proof_key_id" CHAR(64),
    "delegation_key" TEXT,
    "delegation_key_id" CHAR(64),
    "legacy_token_id" UUID,
    "service_account_id" UUID,
    "current_token_id" UUID,
    "previous_token_id" UUID,
    "next_token_id" UUID,
    "next_deadline" TIMESTAMP(3),
    "next_overlap_minutes" INTEGER,
    "next_delegation_key" TEXT,
    "next_delegation_key_id" CHAR(64),
    "activated_at" TIMESTAMP(3),
    "cutover_at" TIMESTAMP(3),
    "approved_by" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_pairings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_pairing_nonces" (
    "tenant_id" UUID NOT NULL,
    "pairing_id" UUID NOT NULL,
    "nonce" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_pairing_nonces_pkey" PRIMARY KEY ("tenant_id","pairing_id","nonce")
);

-- CreateIndex
CREATE INDEX "service_pairings_tenant_id_created_at_id_idx" ON "service_pairings"("tenant_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "service_pairings_tenant_id_target_instance_id_idx" ON "service_pairings"("tenant_id", "target", "instance_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_pairings_tenant_id_id_key" ON "service_pairings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "service_pairings_tenant_id_service_account_id_key" ON "service_pairings"("tenant_id", "service_account_id");

-- CreateIndex
CREATE INDEX "service_pairing_nonces_tenant_id_expires_at_idx" ON "service_pairing_nonces"("tenant_id", "expires_at");

-- AddForeignKey
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_tenant_id_pairing_id_fkey" FOREIGN KEY ("tenant_id", "pairing_id") REFERENCES "service_pairings"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_pairings" ADD CONSTRAINT "service_pairings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_pairings" ADD CONSTRAINT "service_pairings_tenant_id_service_account_id_fkey" FOREIGN KEY ("tenant_id", "service_account_id") REFERENCES "service_accounts"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_pairing_nonces" ADD CONSTRAINT "service_pairing_nonces_tenant_id_pairing_id_fkey" FOREIGN KEY ("tenant_id", "pairing_id") REFERENCES "service_pairings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_paired_certificate_check"
  CHECK (("pairing_id" IS NULL) = ("peer_fingerprint" IS NULL));

ALTER TABLE "service_pairings" ADD CONSTRAINT "service_pairings_contract_check"
  CHECK ("target" IN ('harness', 'design-suite')
    AND "status" IN ('open', 'claimed', 'approved', 'provisioned', 'active', 'revoked', 'lost', 'expired')
    AND ("target" <> 'design-suite'
      OR ("mode" = 'machine' AND "legacy_token_id" IS NULL AND "scopes" = ARRAY['identity.membership.verify']::text[])));

DO $$
DECLARE
  relation_name TEXT;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['service_pairings', 'service_pairing_nonces'] LOOP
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

COMMIT;
