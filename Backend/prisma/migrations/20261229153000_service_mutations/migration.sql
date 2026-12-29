-- CreateTable
CREATE TABLE "service_mutations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "token_id" UUID NOT NULL,
    "service_account_id" UUID NOT NULL,
    "binding_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "prepare_step_id" UUID NOT NULL,
    "operation" TEXT NOT NULL,
    "service_grant_version" INTEGER NOT NULL,
    "token_grant_version" INTEGER NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "argument_hash" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "encrypted_proposal" JSONB,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "result" JSONB,
    "decided_by" UUID,
    "decided_at" TIMESTAMP(3),
    "execute_step_id" UUID,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "retain_until" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_mutations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_mutations_tenant_id_status_expires_at_idx" ON "service_mutations"("tenant_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "service_mutations_tenant_id_retain_until_idx" ON "service_mutations"("tenant_id", "retain_until");

-- CreateIndex
CREATE INDEX "service_mutations_tenant_id_binding_id_run_id_idx" ON "service_mutations"("tenant_id", "binding_id", "run_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_mutations_idempotency_key" ON "service_mutations"("tenant_id", "service_account_id", "actor_id", "operation", "idempotency_key");

-- AddForeignKey
ALTER TABLE "service_mutations" ADD CONSTRAINT "service_mutations_tenant_id_token_id_fkey" FOREIGN KEY ("tenant_id", "token_id") REFERENCES "api_tokens"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "service_mutations" ADD CONSTRAINT "service_mutations_status_check"
  CHECK ("status" IN ('pending', 'approved', 'rejected', 'expired', 'executing', 'succeeded', 'conflict', 'failed', 'cancelled'));
ALTER TABLE "service_mutations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "service_mutations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "service_mutations"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "service_mutations" TO carpenters_tenant_app;
  END IF;
END $$;
