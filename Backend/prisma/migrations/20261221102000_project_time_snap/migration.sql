CREATE TABLE project_time_snaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  date date NOT NULL,
  day_revision integer NOT NULL,
  fingerprint text NOT NULL,
  source jsonb NOT NULL,
  allocations jsonb NOT NULL,
  options jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('applied', 'dismissed', 'reverted', 'stale')),
  created_by uuid NOT NULL,
  ended_by uuid,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at timestamptz(3),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships(tenant_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX project_time_snaps_tenant_id_user_id_date_status_idx ON project_time_snaps(tenant_id, user_id, date, status);
ALTER TABLE project_time_snaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_time_snaps FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON project_time_snaps
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
    GRANT SELECT, INSERT, UPDATE ON project_time_snaps TO carpenters_tenant_app;
  END IF;
END $$;

CREATE FUNCTION lock_employee_project_time() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lock_tenant uuid; lock_employee uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    lock_tenant := NEW.tenant_id;
    lock_employee := NEW.user_id;
  ELSE
    lock_tenant := OLD.tenant_id;
    lock_employee := OLD.user_id;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('employee-time:' || lock_tenant || ':' || lock_employee, 0));
  IF current_setting('app.work_time_restore', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    IF TG_OP = 'DELETE' OR ROW(OLD.project_id, OLD.work_type, OLD.custom_work_type, OLD.started_at, OLD.ended_at, OLD.duration, OLD.user_id)
        IS DISTINCT FROM ROW(NEW.project_id, NEW.work_type, NEW.custom_work_type, NEW.started_at, NEW.ended_at, NEW.duration, NEW.user_id) THEN
      UPDATE project_time_snaps SET status = 'stale', ended_at = CURRENT_TIMESTAMP
      WHERE tenant_id = lock_tenant AND user_id = lock_employee AND status = 'applied'
        AND source @> jsonb_build_array(jsonb_build_object('id', OLD.id));
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.started_at IS NOT NULL THEN
    UPDATE project_time_snaps AS snap SET status = 'stale', ended_at = CURRENT_TIMESTAMP
    WHERE snap.tenant_id = NEW.tenant_id AND snap.user_id = NEW.user_id AND snap.status = 'applied'
      AND NOT (snap.source @> jsonb_build_array(jsonb_build_object('id', NEW.id)))
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(snap.allocations) AS allocation
        WHERE (allocation->>'startedAt')::timestamptz < COALESCE(NEW.ended_at AT TIME ZONE 'UTC', 'infinity')
          AND (allocation->>'endedAt')::timestamptz > NEW.started_at AT TIME ZONE 'UTC'
      );
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER time_entries_employee_write_lock
  BEFORE INSERT OR UPDATE OR DELETE ON time_entries FOR EACH ROW EXECUTE FUNCTION lock_employee_project_time();
