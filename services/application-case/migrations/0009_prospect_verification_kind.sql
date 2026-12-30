-- Upgrade databases that applied the earlier handoff schema before the proof kind was added.
-- Existing confirmations without a recorded kind cannot be safely inferred.
BEGIN;
ALTER TABLE application_case.dsa_prospect_confirmations
    ADD COLUMN IF NOT EXISTS verification_kind text;
ALTER TABLE application_case.dsa_prospect_confirmations
    DROP CONSTRAINT IF EXISTS dsa_prospect_confirmations_verification_kind_check;
ALTER TABLE application_case.dsa_prospect_confirmations
    ALTER COLUMN verification_kind SET NOT NULL,
    ADD CONSTRAINT dsa_prospect_confirmations_verification_kind_check
      CHECK (verification_kind IN ('EMAIL','LOCAL_TESTER'));
ALTER TABLE application_case.tenant_identity DROP CONSTRAINT tenant_identity_schema_version_check;
UPDATE application_case.tenant_identity SET schema_version=9 WHERE singleton AND schema_version=8;
ALTER TABLE application_case.tenant_identity ADD CONSTRAINT tenant_identity_schema_version_check CHECK (schema_version=9);
COMMIT;
