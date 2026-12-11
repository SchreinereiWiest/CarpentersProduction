ALTER TABLE "work_assignments" ADD COLUMN "is_office" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "work_assignments_tenant_id_is_office_status_due_date_idx"
  ON "work_assignments"("tenant_id", "is_office", "status", "due_date");

ALTER TABLE "management_transactions"
  ADD COLUMN "customer_id" UUID,
  ADD COLUMN "commission_id" UUID,
  ADD COLUMN "document_date" DATE,
  ADD COLUMN "expected_date" DATE,
  ADD COLUMN "cancelled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "source_snapshot" JSONB,
  ADD COLUMN "series_id" UUID,
  ADD COLUMN "occurrence_date" DATE,
  ADD COLUMN "repeat_months" INTEGER,
  ADD COLUMN "repeat_until" DATE,
  ADD COLUMN "reminder_assignee_id" UUID,
  ADD COLUMN "assignment_id" UUID;
CREATE UNIQUE INDEX "management_transactions_tenant_id_series_id_occurrence_date_key"
  ON "management_transactions"("tenant_id", "series_id", "occurrence_date");
CREATE INDEX "management_transactions_tenant_id_basis_expected_date_idx"
  ON "management_transactions"("tenant_id", "basis", "expected_date");

ALTER TABLE "management_payments" ADD COLUMN "source" TEXT;

CREATE TABLE "management_opening_balances" (
  "tenant_id" UUID PRIMARY KEY REFERENCES "tenants"("id") ON DELETE CASCADE,
  "date" DATE NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "note" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE "management_opening_balances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "management_opening_balances" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "management_opening_balances"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "management_opening_balances" TO carpenters_tenant_app;
  END IF;
END $$;

ALTER TABLE "management_transactions"
  ADD CONSTRAINT "management_transactions_tenant_customer_fkey"
    FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE SET NULL ("customer_id") ON UPDATE CASCADE,
  ADD CONSTRAINT "management_transactions_tenant_commission_fkey"
    FOREIGN KEY ("tenant_id", "commission_id") REFERENCES "commissions"("tenant_id", "id") ON DELETE SET NULL ("commission_id") ON UPDATE CASCADE,
  ADD CONSTRAINT "management_transactions_tenant_work_assignment_fkey"
    FOREIGN KEY ("tenant_id", "assignment_id") REFERENCES "work_assignments"("tenant_id", "id") ON DELETE SET NULL ("assignment_id") ON UPDATE CASCADE;
