-- Duka OS initial schema.
--
-- Every business-owned row carries business_id, and row-level security limits
-- the application role (duka_app) to the business set for the current
-- transaction with set_config('app.business_id', ..., true). The API never
-- connects as the table owner, so a missing WHERE clause cannot leak another
-- shop's data.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'duka_app') THEN
    CREATE ROLE duka_app NOLOGIN;
  END IF;
END
$$;

CREATE FUNCTION current_business_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.business_id', true), '')::uuid
$$;

CREATE TABLE businesses (
  id          uuid PRIMARY KEY,
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id    uuid NOT NULL REFERENCES businesses(id),
  email          text NOT NULL UNIQUE CHECK (email = lower(email)),
  name           text NOT NULL,
  password_hash  text NOT NULL,
  role           text NOT NULL CHECK (role IN ('owner', 'manager', 'cashier')),
  active         boolean NOT NULL DEFAULT true,
  failed_logins  integer NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_business_idx ON users (business_id);

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  user_id     uuid NOT NULL REFERENCES users(id),
  family_id   uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);

CREATE TABLE products (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES businesses(id),
  sku           text NOT NULL,
  name          text NOT NULL,
  price_cents   integer NOT NULL CHECK (price_cents > 0),
  stock         integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  low_stock_at  integer NOT NULL DEFAULT 5 CHECK (low_stock_at >= 0),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, sku)
);

CREATE TABLE sales (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     uuid NOT NULL REFERENCES businesses(id),
  cashier_id      uuid NOT NULL REFERENCES users(id),
  total_cents     integer NOT NULL CHECK (total_cents > 0),
  payment_method  text NOT NULL CHECK (payment_method IN ('cash', 'mpesa')),
  status          text NOT NULL CHECK (status IN ('pending_payment', 'paid', 'failed', 'voided')),
  customer_phone  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  paid_at         timestamptz
);
CREATE INDEX sales_business_created_idx ON sales (business_id, created_at);

CREATE TABLE sale_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id       uuid NOT NULL REFERENCES businesses(id),
  sale_id           uuid NOT NULL REFERENCES sales(id),
  product_id        uuid NOT NULL REFERENCES products(id),
  quantity          integer NOT NULL CHECK (quantity > 0),
  unit_price_cents  integer NOT NULL CHECK (unit_price_cents > 0),
  line_total_cents  integer NOT NULL CHECK (line_total_cents > 0)
);
CREATE INDEX sale_lines_sale_idx ON sale_lines (sale_id);

CREATE TABLE mpesa_payments (
  id                    uuid PRIMARY KEY,
  business_id           uuid NOT NULL REFERENCES businesses(id),
  sale_id               uuid NOT NULL UNIQUE REFERENCES sales(id),
  phone                 text NOT NULL,
  amount_kes            integer NOT NULL CHECK (amount_kes > 0),
  callback_secret_hash  text NOT NULL,
  checkout_request_id   text UNIQUE,
  merchant_request_id   text,
  status                text NOT NULL CHECK (status IN ('initiating', 'pending', 'completed', 'failed')),
  receipt_number        text,
  result_code           integer,
  result_desc           text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  completed_at          timestamptz
);

-- Append-only record of who did what. The app role may insert and read, and a
-- trigger stops anyone, the owner included, from changing history.
CREATE TABLE audit_log (
  id             bigserial PRIMARY KEY,
  business_id    uuid NOT NULL REFERENCES businesses(id),
  actor_user_id  uuid,
  action         text NOT NULL,
  entity         text NOT NULL,
  entity_id      text,
  details        jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip             text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_business_created_idx ON audit_log (business_id, created_at DESC);

CREATE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END
$$;

CREATE TRIGGER audit_log_no_update_or_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- Row-level security ------------------------------------------------------

ALTER TABLE businesses     ENABLE ROW LEVEL SECURITY;
ALTER TABLE users          ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE products       ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales          ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_lines     ENABLE ROW LEVEL SECURITY;
ALTER TABLE mpesa_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log      ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON businesses
  USING (id = current_business_id()) WITH CHECK (id = current_business_id());

-- Login happens before the business is known, so a user row is also visible
-- when the transaction has declared the exact e-mail address being signed in.
CREATE POLICY tenant_isolation ON users
  USING (
    business_id = current_business_id()
    OR email = nullif(current_setting('app.auth_email', true), '')
  )
  WITH CHECK (business_id = current_business_id());

CREATE POLICY tenant_isolation ON refresh_tokens
  USING (business_id = current_business_id()) WITH CHECK (business_id = current_business_id());
CREATE POLICY tenant_isolation ON products
  USING (business_id = current_business_id()) WITH CHECK (business_id = current_business_id());
CREATE POLICY tenant_isolation ON sales
  USING (business_id = current_business_id()) WITH CHECK (business_id = current_business_id());
CREATE POLICY tenant_isolation ON sale_lines
  USING (business_id = current_business_id()) WITH CHECK (business_id = current_business_id());
CREATE POLICY tenant_isolation ON mpesa_payments
  USING (business_id = current_business_id()) WITH CHECK (business_id = current_business_id());
CREATE POLICY tenant_isolation ON audit_log
  USING (business_id = current_business_id()) WITH CHECK (business_id = current_business_id());

-- Least privilege: money records are never deleted, only voided.
GRANT USAGE ON SCHEMA public TO duka_app;
GRANT EXECUTE ON FUNCTION current_business_id() TO duka_app;
GRANT SELECT, INSERT, UPDATE ON businesses, users, products, sales, sale_lines, mpesa_payments TO duka_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON refresh_tokens TO duka_app;
GRANT SELECT, INSERT ON audit_log TO duka_app;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO duka_app;
