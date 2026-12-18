CREATE TYPE "CustomerSalutation" AS ENUM ('herr', 'frau', 'neutral');

ALTER TABLE "customers"
  ADD COLUMN "salutation" "CustomerSalutation",
  ADD COLUMN "academic_title" TEXT,
  ADD COLUMN "name_2" TEXT,
  ADD COLUMN "preferred_postal_address_id" UUID,
  ADD CONSTRAINT "customers_preferred_postal_address_id_fkey"
    FOREIGN KEY ("preferred_postal_address_id") REFERENCES "customer_addresses"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "customers_preferred_postal_address_id_idx" ON "customers" ("preferred_postal_address_id");

CREATE FUNCTION check_customer_postal_address() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.preferred_postal_address_id IS NOT NULL THEN
    PERFORM 1 FROM customer_addresses
      WHERE id = NEW.preferred_postal_address_id AND customer_id = NEW.id
        AND tenant_id = NEW.tenant_id AND deleted_at IS NULL
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Preferred postal address must belong to this customer and be active'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER check_customer_postal_address
  BEFORE INSERT OR UPDATE OF preferred_postal_address_id, tenant_id, id ON customers
  FOR EACH ROW EXECUTE FUNCTION check_customer_postal_address();

CREATE FUNCTION clear_customer_postal_address() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    UPDATE customers SET preferred_postal_address_id = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = OLD.customer_id AND tenant_id = OLD.tenant_id
        AND preferred_postal_address_id = OLD.id;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER clear_customer_postal_address
  AFTER UPDATE OF deleted_at, customer_id, tenant_id ON customer_addresses
  FOR EACH ROW EXECUTE FUNCTION clear_customer_postal_address();
