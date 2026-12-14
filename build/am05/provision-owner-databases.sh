#!/usr/bin/env bash
set -euo pipefail
container_id="$1"
for service in CI AUDIT CONSENT; do
  for tenant in T001 T002; do
    variable="AM05_${service}_${tenant}_OWNER"
    export AM05_MIGRATION_CONNECTION="${!variable}"
    service_id="audit"
    if [ "$service" = CI ]; then service_id="customer-identity"; fi
    if [ "$service" = CONSENT ]; then service_id="consent"; fi
    dotnet build/Monergy.DatabaseMigrator/bin/Release/net10.0/Monergy.DatabaseMigrator.dll \
      --service "$service_id" --connection-environment AM05_MIGRATION_CONNECTION --repository-root "$PWD"
    database="am05_${service,,}_${tenant,,}"
    runtime="${database}_runtime"
    if [ "$service" = CI ]; then
      docker exec -i "$container_id" psql -U postgres -d "$database" -v ON_ERROR_STOP=1 --set=tenant="$tenant" --set=runtime="$runtime" <<'SQL'
INSERT INTO customer_identity.tenant_identity VALUES (true,:'tenant',1);
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT format('GRANT USAGE ON SCHEMA customer_identity TO %I', :'runtime') \gexec
SELECT format('GRANT SELECT ON ALL TABLES IN SCHEMA customer_identity TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT(session_hash,actor_id,subject_version,device_class,client_family),UPDATE(revoked) ON customer_identity.trusted_sessions TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT,UPDATE(version) ON customer_identity.access_subject_versions TO %I', :'runtime') \gexec
SELECT format('GRANT UPDATE(version) ON customer_identity.access_policy_version TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.access_event_inbox TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT(actor_id,normalized_email) ON customer_identity.tenant_principals TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.provisioning_receipts TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT,UPDATE ON customer_identity.email_access_challenges TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.email_access_events TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT,UPDATE ON customer_identity.customer_profiles TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.customer_profile_receipts TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT,UPDATE ON customer_identity.customer_availability TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.customer_status_changes TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.self_session_receipts TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.account_agreement_publications,customer_identity.account_agreement_acceptances TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.customers,customer_identity.kyc_events,customer_identity.registration_events,customer_identity.persona_invitation_events,customer_identity.customer_owner_link_receipts TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT,UPDATE ON customer_identity.registration_challenges,customer_identity.registered_credentials,customer_identity.persona_credentials,customer_identity.customer_pan TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON customer_identity.customer_pan_receipts,customer_identity.customer_pan_audit TO %I', :'runtime') \gexec
SQL
    elif [ "$service" = CONSENT ]; then
      docker exec -i "$container_id" psql -U postgres -d "$database" -v ON_ERROR_STOP=1 --set=tenant="$tenant" --set=runtime="$runtime" <<'SQL'
INSERT INTO consent.tenant_identity VALUES (true,:'tenant',1);
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT format('GRANT USAGE ON SCHEMA consent TO %I', :'runtime') \gexec
SELECT format('GRANT SELECT ON ALL TABLES IN SCHEMA consent TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON consent.grants,consent.receipts,consent.audit,consent.outbox,consent.provider_grants,consent.provider_evidence TO %I', :'runtime') \gexec
SELECT format('GRANT UPDATE(version,folder_id,revoked_at) ON consent.provider_grants TO %I', :'runtime') \gexec
SELECT format('GRANT UPDATE(revoked_at) ON consent.grants TO %I', :'runtime') \gexec
SELECT format('GRANT UPDATE(version) ON consent.state TO %I', :'runtime') \gexec
SQL
    else
      docker exec -i "$container_id" psql -U postgres -d "$database" -v ON_ERROR_STOP=1 --set=tenant="$tenant" --set=runtime="$runtime" <<'SQL'
INSERT INTO audit.access_tenant_identity VALUES (true,:'tenant',1);
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT format('GRANT USAGE ON SCHEMA audit TO %I', :'runtime') \gexec
SELECT format('GRANT SELECT ON ALL TABLES IN SCHEMA audit TO %I', :'runtime') \gexec
SELECT format('GRANT INSERT ON audit.evidence,audit.inbox,audit.access_event_inbox TO %I', :'runtime') \gexec
SQL
    fi
  done
done
