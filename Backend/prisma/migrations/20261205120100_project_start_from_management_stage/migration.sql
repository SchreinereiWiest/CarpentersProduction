-- Der Zeitstempel der aktuell gespeicherten Phase ist für Altprojekte der verfügbare Startnachweis.
UPDATE "projects" AS project
SET "start_date" = stage."updated_at"
FROM "management_project_stages" AS stage
WHERE project."id" = stage."project_id"
  AND project."tenant_id" = stage."tenant_id"
  AND project."start_date" IS NULL
  AND project."deleted_at" IS NULL
  AND stage."stage_id" IN ('approval', 'production', 'installation');
