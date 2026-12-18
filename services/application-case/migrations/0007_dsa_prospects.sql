CREATE TABLE application_case.dsa_prospects (
    prospect_id text PRIMARY KEY CHECK (prospect_id ~ '^prospect-[0-9a-f]{24}$'),
    tenant_id text NOT NULL REFERENCES application_case.tenant_identity(tenant_id),
    originating_dsa_actor_id text NOT NULL CHECK (originating_dsa_actor_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
    display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120 AND display_name = btrim(display_name)),
    contact_email text NOT NULL CHECK (length(contact_email) BETWEEN 3 AND 320 AND contact_email = lower(contact_email)),
    state text NOT NULL CHECK (state IN ('Draft','Invited','PendingVerification','SetupPending','Active','Cancelled','Expired')),
    version integer NOT NULL CHECK (version >= 1),
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL CHECK (updated_at >= created_at),
    UNIQUE (prospect_id, tenant_id)
);
CREATE UNIQUE INDEX dsa_prospects_one_live_email ON application_case.dsa_prospects(tenant_id,contact_email)
    WHERE state NOT IN ('Cancelled','Expired');
CREATE INDEX dsa_prospects_originating_dsa ON application_case.dsa_prospects(tenant_id,originating_dsa_actor_id,created_at DESC);

CREATE TABLE application_case.dsa_prospect_operations (
    tenant_id text NOT NULL,
    actor_id text NOT NULL CHECK (actor_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
    operation_id text NOT NULL CHECK (operation_id ~ '^[0-9a-f]{32}$'),
    prospect_id text NOT NULL,
    fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id,actor_id,operation_id),
    FOREIGN KEY (prospect_id,tenant_id) REFERENCES application_case.dsa_prospects(prospect_id,tenant_id)
);

CREATE TABLE application_case.dsa_prospect_events (
    event_id text PRIMARY KEY CHECK (event_id ~ '^[0-9a-f]{32}$'),
    prospect_id text NOT NULL,
    tenant_id text NOT NULL,
    action text NOT NULL CHECK (action IN ('Draft','Invited','PendingVerification','SetupPending','Active','Cancelled','Expired')),
    version integer NOT NULL CHECK (version >= 1),
    occurred_at timestamptz NOT NULL,
    UNIQUE (prospect_id,version),
    FOREIGN KEY (prospect_id,tenant_id) REFERENCES application_case.dsa_prospects(prospect_id,tenant_id)
);

ALTER TABLE application_case.tenant_identity
    DROP CONSTRAINT tenant_identity_schema_version_check;
UPDATE application_case.tenant_identity SET schema_version=7 WHERE singleton AND schema_version=6;
ALTER TABLE application_case.tenant_identity
    ADD CONSTRAINT tenant_identity_schema_version_check CHECK (schema_version = 7);
REVOKE ALL ON application_case.dsa_prospects,application_case.dsa_prospect_operations,application_case.dsa_prospect_events FROM PUBLIC;
