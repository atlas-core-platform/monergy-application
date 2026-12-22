# P3-11 — Customer acquisition and onboarding closure

Status: **IN PROGRESS — P0 existing Customer-owner link implementation candidate; live acceptance NOT RUN**.
Initiated by CTO approval on 2026-11-30 after reviewing the newly created organization with three People-onboarded personas: Customer, DSA and Financial Advisor.

## Confirmed product gap

People provisioning/role membership and C&I Customer ownership are separate.
Existing People-onboarded customers with Customer-role membership and persona credentials cannot open their Customer workspace until a durable C&I-owned Customer/owner record exists.
The supported SMTP/OTP self-registration journey intentionally refuses to claim an existing imported email. That safeguard must remain.

The DSA workspace currently only lists/accepts Customer-submitted assistance cases. It does not originate customers or manage a DSA-led acquisition pipeline.
The Advisor workspace has implemented assigned-customer advisory functions but no integrated first-use path when customers, assignments, resource grants and Consent are missing.
P3-10 technical persona UI acceptance must not be represented as complete business-journey acceptance.

## P0-A — Governed link of an existing Customer-role actor (this candidate)

- Tenant Administrator opens Customers and selects **Complete Customer onboarding** from active Customer-role members.
- Access Management checks actual Customer role, active non-administrator membership, consistent policy version and matching email; browser cannot choose a role.
- Customer & Identity requires the exact tenant principal and same normalized email, activated persona credential, no existing Customer owner link (active or inactive), and unique idempotent operation.
- One atomic C&I transaction creates a new active Customer, immutable owner-actor association, profile display name and operation receipt. No existing Customer ownership is rewritten.
- No new password, implicit terms/consent acceptance, customer sharing, DSA assignment, Advisor assignment, role change or financial access is created.
- An unexpected/suspended/foreign/memberless identity is rejected rather than redirected to a new email or modified directly in SQL.
- Retained tenant DBs are migrated additively; permissions remain owner-scoped; no data reset.
- Customer still completes configured self-service setup/agreements when required. Email-ownership verification is _not_ claimed merely because an administrator links an identity.

### P0-A acceptance (required before closing)

1. Real browser: Organization Admin creates a Customer-role People identity; the identity activates its password.
2. Admin links that exact actor via Customers without changing its email or password.
3. Linked actor signs into its own tenant/customer route and reaches required setup, then Customer workspace.
4. Retry the same operation: identical receipt and exactly one Customer/owner row; changed payload conflicts.
5. Wrong-tenant, non-Customer role, disabled membership, duplicate owner, inactive credential, operator with no TenantAdmin and changed policy are denied.
6. Verify C&I PG records, grants, immutable receipt, session invalidation semantics, restart survival, and no regressions to SMTP/OTP registration.
7. Run tests, TypeScript, ESLint, Docker compose, installed Chrome and tenant isolation. No business acceptance before receipts.

## Next dependent journeys (not implemented by P0-A)

### P0-B — DSA-led acquisition

- DSA creates an unclaimed, tenant-bound **prospect/invitation**, with consent-aware contact handling.
- C&I confirms the invitation with the target person and owns identity/account activation and Customer ownership.
- A DSA never claims a customer's existing identity or email solely from prospect data.
- Track invited, pending verification, setup pending, active, cancelled and expired states; scoped DSA access, idempotency, audit, restart, isolation and retry.
- Decide allowed invitation delivery for LOCAL acceptance without portraying tester verification as email ownership.

### P1-C — DSA servicing and Advisor handoff

- DSA can track only authorized customer onboarding and cases; no automatic financial read authority.
- Governed assignment of Customer to Advisor; Access Management role/resource grants and live customer Consent remain separate mandatory checks.
- Advisor's assigned-customer list, financial review, notes and preparation stages must be proven in one real browser journey.

## Governance gates

P0-A source and tests on candidate branch are not physical acceptance.
P0-B and P1-C are **NOT IMPLEMENTED** by this candidate.
No silent Default Access Pack mutation, authorization bypass, direct database repair, or fabricated Consent is permitted.
