CREATE TABLE work_account_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('adjustment', 'carryover', 'compensatory')),
  minutes integer NOT NULL CHECK (minutes <> 0),
  status text NOT NULL CHECK (status IN ('requested', 'confirmed', 'rejected')),
  source_id uuid,
  reason text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  reviewed_by uuid,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at timestamptz(3),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX work_account_entries_tenant_id_user_id_date_idx ON work_account_entries(tenant_id, user_id, date);
CREATE INDEX work_account_entries_tenant_id_user_id_source_id_idx ON work_account_entries(tenant_id, user_id, source_id);

ALTER TABLE work_account_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_account_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON work_account_entries
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE ON work_account_entries TO carpenters_tenant_app;
  END IF;
END $$;
