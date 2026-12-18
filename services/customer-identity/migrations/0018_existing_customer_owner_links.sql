-- P0: Tenant-admin governed completion of an existing Customer-role identity.
-- An immutable receipt records the authorization decision and exact owner binding;
-- no legal acceptance, Consent or business financial permissions are invented.
CREATE TABLE customer_identity.customer_owner_link_receipts (
    operation_id uuid PRIMARY KEY,
    actor_id text NOT NULL UNIQUE REFERENCES customer_identity.tenant_principals(actor_id),
    customer_id text NOT NULL UNIQUE REFERENCES customer_identity.customers(customer_id),
    administrator_actor_id text NOT NULL REFERENCES customer_identity.tenant_principals(actor_id),
    normalized_email text COLLATE "C" NOT NULL,
    display_name text NOT NULL,
    policy_version bigint NOT NULL CHECK (policy_version > 0),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (length(btrim(display_name)) BETWEEN 1 AND 120)
);
REVOKE ALL ON customer_identity.customer_owner_link_receipts FROM PUBLIC;
