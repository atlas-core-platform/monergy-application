CREATE TABLE application_case.dsa_prospect_bindings (
    binding_id text PRIMARY KEY CHECK (binding_id ~ '^[0-9a-f]{32}$'),
    tenant_id text NOT NULL,
    prospect_id text NOT NULL,
    actor_id text NOT NULL CHECK (actor_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
    administrator_id text NOT NULL,
    operation_id text NOT NULL CHECK (operation_id ~ '^[0-9a-f]{32}$'),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (tenant_id, prospect_id),
    UNIQUE (tenant_id, actor_id),
    UNIQUE (tenant_id, operation_id),
    UNIQUE (binding_id, tenant_id, prospect_id, actor_id),
    FOREIGN KEY (prospect_id, tenant_id) REFERENCES application_case.dsa_prospects(prospect_id, tenant_id)
);
CREATE TABLE application_case.dsa_prospect_confirmations (
    binding_id text PRIMARY KEY,
    tenant_id text NOT NULL,
    prospect_id text NOT NULL,
    actor_id text NOT NULL,
    customer_id text NOT NULL,
    verification_id uuid NOT NULL,
    verified_at timestamptz NOT NULL,
    verification_kind text NOT NULL CHECK (verification_kind IN ('EMAIL','LOCAL_TESTER')),
    confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (binding_id, tenant_id, prospect_id, actor_id)
      REFERENCES application_case.dsa_prospect_bindings(binding_id, tenant_id, prospect_id, actor_id)
);
ALTER TABLE application_case.tenant_identity DROP CONSTRAINT tenant_identity_schema_version_check;
UPDATE application_case.tenant_identity SET schema_version=8 WHERE singleton AND schema_version=7;
ALTER TABLE application_case.tenant_identity ADD CONSTRAINT tenant_identity_schema_version_check CHECK (schema_version=8);
REVOKE ALL ON application_case.dsa_prospect_bindings,application_case.dsa_prospect_confirmations FROM PUBLIC;
