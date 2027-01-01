# UAT-C02-DEF-001 — governed prospect handoff

## Approved contract

A DSA records a Draft prospect. An authorized Organization Administrator explicitly binds that prospect to an authoritative Customer actor identifier within the same tenant. Names and email addresses are display information, never binding keys. Binding grants no Customer workspace, financial access, or Consent.

Customer & Identity supplies recipient verification and confirms the current active Customer ownership relationship. The authenticated Customer confirms the specific binding. Application Case owns the binding, confirmation and lifecycle events, with tenant-scoped uniqueness and transactional serialization. Only the governed transition can make the prospect Active. Retries of the identical operation return the recorded result; conflicting identities or operations fail closed.

A genuine verified email event is distinct from protected LOCAL tester activation. The latter is simulated evidence only, accepted solely under explicitly enabled LOCAL/Development configuration. Neither DSA selection nor membership alone proves recipient verification. Pending or expired activation cannot complete the handoff.

## Boundaries

Access Management remains the authorization owner. Consent remains independent. No financial data is shared and no credentials are created by the DSA. Existing onboarding and credential lifecycle behavior remain separate. Verification, ownership, and binding must refer to the same tenant and actor. Immutable confirmation and lifecycle records preserve the audit trail.

## Acceptance

Focused automated coverage and physical results are recorded in the UAT-C02 execution report. Physical acceptance and release qualification must be established against the final source. Global acceptedThrough remains T1-06 and Business accepted remains 0. P3-11C remains planned.

### Focused physical checkpoint

Migration 0009 upgrades earlier handoff schemas to record verification kind without inferring legacy evidence. The provisioning owner reconciles only the approved handoff migrations against persisted tenant bindings. A disposable PostgreSQL test verifies both the upgrade and fail-closed legacy rows, with separate restricted-runtime tests for concurrent and conflicting handoff operations.

Two synthetic Customer sessions confirmed explicit bindings and reached their own workspaces. The originating DSA observed the second prospect Active after refresh. Both records persisted across the Case restart. The retained profile reported 14/14 readiness. Further authenticated forbidden-route browser variants remain open. LOCAL tester activation is simulated only.

### UAT-C02-DEF-001 — focused LOCAL handoff closure, 2026-12-30

The dedicated synthetic existing-identity variant completed through the supported UI. The Customer independently activated and signed in; the administrator recorded an explicit prospect binding, the Customer confirmed it, and the originating DSA saw Active. Read-only owner evidence showed one binding, one confirmation, LOCAL_TESTER proof, and no Consent grants for the new Customer. The previously accepted new-invitation and restart receipts remain valid.

Authenticated Customer and DSA navigation did not expose People or Customers administration respectively. Tenant A DSA sign-in at Tenant B was rejected. A harmless upload against an existing revoked case permission returned the UI's denied-or-unconfirmed message. The exact HTTP status was not observed; the UI did not offer an unassigned case for direct submission. An expired-grant browser fixture and production email verification remain unverified. These are separate from the scoped prospect handoff; no full CU-47 or DS-04 acceptance is claimed.

All six retained Case databases report schema 9 with a non-null verification kind and its check constraint. Disposable PostgreSQL tests cover forward migration, fail-closed legacy confirmations, and serialized conflicting operations. Existing 57/57 Case, 3/3 physical PostgreSQL, 22/22 credential, 14/14 owner-link, 34/34 React, 41/41 governed preview and scoped build/format evidence is retained. No executable source changed during this final checkpoint.

LOCAL GO for the bounded prospect handoff. SYNC requires the exact committed candidate and Expert reconciliation. MERGE is not authorized and DELIVERY remains pending. Global acceptedThrough=T1-06, Business accepted=0 and P3-11C remains planned. Broader UAT cases retain their partial status.
