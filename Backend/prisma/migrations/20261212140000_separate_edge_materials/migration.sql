BEGIN;

CREATE TYPE "MaterialKind" AS ENUM ('plate', 'edge');

ALTER TABLE "materials"
    ADD COLUMN "kind" "MaterialKind" NOT NULL DEFAULT 'plate',
    ADD COLUMN "edge_material_id" UUID;

CREATE INDEX "materials_tenant_id_edge_material_id_idx" ON "materials" ("tenant_id", "edge_material_id");

ALTER TABLE "materials"
    ADD CONSTRAINT "materials_tenant_id_edge_material_id_fkey"
    FOREIGN KEY ("tenant_id", "edge_material_id") REFERENCES "materials" ("tenant_id", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Keep runtime policies enabled while allowing the table owner to backfill all tenants.
ALTER TABLE "materials" NO FORCE ROW LEVEL SECURITY;

-- Plates with identical edge data for the same decor share one new edge.
WITH source AS (
    SELECT *,
        first_value(id) OVER (
            PARTITION BY tenant_id, NULLIF(btrim(material_number), ''),
                NULLIF(btrim(edge_article_number), ''), edge_supplier_id, edge_price_per_meter,
                edge_purchase_length, CASE
                    WHEN NULLIF(btrim(material_number), '') IS NULL
                     AND NULLIF(btrim(edge_article_number), '') IS NULL THEN id
                END
            ORDER BY created_at, id
        ) AS representative
    FROM materials
    WHERE NULLIF(btrim(edge_article_number), '') IS NOT NULL OR edge_price_per_meter IS NOT NULL
       OR edge_supplier_id IS NOT NULL OR edge_purchase_length <> 75
), edge_numbers AS (
    SELECT *, gen_random_uuid() AS edge_id,
        COALESCE(NULLIF(btrim(material_number), ''), NULLIF(btrim(edge_article_number), ''), 'Kante') AS base_number
    FROM source WHERE id = representative
), numbered AS (
    SELECT *, row_number() OVER (PARTITION BY tenant_id, lower(base_number) ORDER BY created_at, id) AS number_index
    FROM edge_numbers
), inserted AS (
    INSERT INTO materials (
        id, tenant_id, kind, material_number, name, manufacturer, category, width, height,
        edge_article_number, edge_price_per_meter, edge_purchase_length, edge_supplier_id, updated_at
    )
    SELECT edge_id, tenant_id, 'edge',
        base_number || '-K' || CASE WHEN number_index > 1 THEN '-' || number_index ELSE '' END,
        name, manufacturer, 'Kanten', 0, 0,
        NULLIF(btrim(edge_article_number), ''), edge_price_per_meter, edge_purchase_length, edge_supplier_id, now()
    FROM numbered
    RETURNING id
)
UPDATE materials AS plate
SET edge_material_id = numbered.edge_id
FROM source JOIN numbered ON source.representative = numbered.id
JOIN inserted ON numbered.edge_id = inserted.id
WHERE plate.id = source.id;

ALTER TABLE "materials" FORCE ROW LEVEL SECURITY;

ALTER TABLE "materials" ADD CONSTRAINT "materials_edge_requires_number"
    CHECK ("kind" <> 'edge' OR (NULLIF(btrim("material_number"), '') IS NOT NULL AND "edge_material_id" IS NULL));

CREATE UNIQUE INDEX "materials_edge_number_unique"
    ON "materials" ("tenant_id", lower(btrim("material_number"))) WHERE "kind" = 'edge';

COMMIT;
