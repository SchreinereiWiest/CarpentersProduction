ALTER TABLE "work_assignments"
  ALTER COLUMN "source_id" DROP NOT NULL,
  ALTER COLUMN "assignee_id" DROP NOT NULL,
  ADD COLUMN "project_id" UUID,
  ADD COLUMN "is_private" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "due_date" DATE,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  DROP CONSTRAINT "work_assignments_assignee_id_fkey",
  ADD CONSTRAINT "work_assignments_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "work_assignments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "work_assignments_tenant_project_fkey" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE SET NULL ("project_id") ON UPDATE CASCADE;

CREATE INDEX "work_assignments_tenant_id_kind_source_id_idx" ON "work_assignments"("tenant_id", "kind", "source_id");

CREATE TABLE "work_assignment_participants" (
  "tenant_id" UUID NOT NULL,
  "assignment_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  PRIMARY KEY ("tenant_id", "assignment_id", "user_id"),
  FOREIGN KEY ("tenant_id", "assignment_id") REFERENCES "work_assignments"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("tenant_id", "user_id") REFERENCES "tenant_memberships"("tenant_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "work_assignment_participants_tenant_id_user_id_idx" ON "work_assignment_participants"("tenant_id", "user_id");

CREATE TABLE "work_assignment_activities" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "assignment_id" UUID NOT NULL,
  "actor_id" UUID REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "kind" TEXT NOT NULL,
  "body" TEXT,
  "details" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("tenant_id", "assignment_id") REFERENCES "work_assignments"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "work_assignment_activities_tenant_id_assignment_id_created_at_idx"
  ON "work_assignment_activities"("tenant_id", "assignment_id", "created_at");

UPDATE "work_assignments" AS a
SET "project_id" = p."id"
FROM "projects" p
WHERE a."kind" = 'project' AND p."id" = a."source_id" AND p."tenant_id" = a."tenant_id";

UPDATE "work_assignments" AS a
SET "project_id" = d."project_id"
FROM "commercial_documents" d
WHERE a."kind" = 'commercial_document' AND d."id" = a."source_id" AND d."tenant_id" = a."tenant_id";

UPDATE "work_assignments" AS a
SET "project_id" = d."project_id"
FROM "paperless_documents" d
WHERE a."kind" = 'paperless_document' AND d."id" = a."source_id" AND d."tenant_id" = a."tenant_id";

INSERT INTO "work_assignment_participants" ("tenant_id", "assignment_id", "user_id")
SELECT a."tenant_id", a."id", a."assignee_id" FROM "work_assignments" a
JOIN "tenant_memberships" m ON m."tenant_id" = a."tenant_id" AND m."user_id" = a."assignee_id";

INSERT INTO "work_assignment_activities" ("tenant_id", "assignment_id", "actor_id", "kind", "created_at")
SELECT "tenant_id", "id", "created_by", 'created', "created_at" FROM "work_assignments";

INSERT INTO "work_assignment_activities" ("tenant_id", "assignment_id", "actor_id", "kind", "details", "created_at")
SELECT "tenant_id", "id", "assignee_id", 'status', '{"to":"completed"}', "completed_at"
FROM "work_assignments" WHERE "completed_at" IS NOT NULL;

UPDATE "work_assignments" SET "status" = 'completed' WHERE "status" = 'dismissed';

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['work_assignment_participants', 'work_assignment_activities'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpenters_tenant_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO carpenters_tenant_app', table_name);
    END IF;
  END LOOP;
END $$;
