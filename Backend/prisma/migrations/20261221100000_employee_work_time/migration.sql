CREATE TABLE work_intervals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('work', 'break')),
  source text NOT NULL CHECK (source IN ('manual', 'clock', 'imported')),
  start_at timestamptz(3) NOT NULL,
  end_at timestamptz(3) CHECK (end_at > start_at),
  label text,
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL,
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX work_intervals_tenant_id_user_id_start_at_idx ON work_intervals(tenant_id, user_id, start_at);

CREATE TABLE employee_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  effective_from date NOT NULL,
  effective_to date CHECK (effective_to > effective_from),
  week jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (tenant_id, user_id, effective_from),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE company_work_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  effective_from date NOT NULL,
  settings jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (tenant_id, effective_from)
);

CREATE TABLE employee_absences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('vacation', 'sick', 'compensatory', 'other', 'company-closed', 'holiday')),
  status text NOT NULL CHECK (status IN ('requested', 'confirmed', 'rejected', 'cancelled')),
  start_at timestamptz(3) NOT NULL,
  end_at timestamptz(3) NOT NULL CHECK (end_at > start_at),
  all_day boolean NOT NULL,
  note text,
  calendar_event_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL,
  UNIQUE (tenant_id, calendar_event_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (tenant_id, calendar_event_id) REFERENCES calendar_events(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX employee_absences_tenant_id_user_id_start_at_end_at_idx ON employee_absences(tenant_id, user_id, start_at, end_at);

CREATE TABLE work_day_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  date date NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  status text NOT NULL CHECK (status IN ('confirmed', 'reopened')),
  snapshot jsonb NOT NULL,
  actor_id uuid NOT NULL,
  reason text,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (tenant_id, user_id, date, revision),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
);

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['work_intervals', 'employee_schedules', 'company_work_schedules', 'employee_absences', 'work_day_revisions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
      IF table_name = 'work_day_revisions' THEN
        EXECUTE format('GRANT SELECT, INSERT ON %I TO carpenters_tenant_app', table_name);
      ELSE
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO carpenters_tenant_app', table_name);
      END IF;
    END IF;
  END LOOP;
END $$;
