# P3-11 P0-B — DSA prospect intake, source unit 1

Status: **SOURCE CANDIDATE ONLY — NOT A LIVE CUSTOMER ACQUISITION FEATURE**.

## Boundary implemented

`DsaProspectPolicy` is a pure domain contract with a DSA-gated input validator, normalized contact email, explicit contact-purpose acknowledgement, strict idempotency-key syntax and a restricted lifecycle.

- A DSA may propose contact details but cannot attest recipient email verification, provision an identity, grant Consent, or mark a Customer active.
- Only an explicit Customer & Identity transition authority can advance invitation, verification and activation states; separate evidence flags are required before setup and activation.
- Cancelled, expired and active states are terminal. Neither this policy nor a caller may interpret a contact-purpose acknowledgement as marketing, privacy, or financial-data Consent.
- The policy does **not** persist records, verify the caller's assignment to a particular stored prospect, send email, verify a token, enforce invitation expiry based on wall clock, or activate an account. Those are owner responsibilities still to be built.

## Source and tests

- `services/application-case/Application/DsaProspectPolicy.cs`
- `tests/application-case/Monergy.ApplicationCase.Tests/DsaProspectPolicyTests.cs`

Test cases cover DSA role and context denial, invalid input, contact-purpose gating, DSA inability to assert verification, Customer & Identity evidence requirements and terminal-state semantics.

## Remaining implementation, in dependency order

1. **Application Case store:** additive tenant-scoped prospect/mutation/operation/event tables, uniqueness and row-level operational boundary; stable idempotency for create, cancel, list and status. DSA may see only its own prospects or explicitly authorized assignments, not other DSAs' contact details.
2. **C&I owner contract:** recipient invitation with safe link/token handling and expiration; configured email delivery; verified recipient completion; collision rules for already-registered People identities; durable C&I Customer ownership in an atomic verified transaction. No direct DSA write to C&I tables.
3. **Service adapter:** server derives tenant/actor/policy and revalidates before every mutation. Cross-tenant, cross-DSA, stale authority, backend failure and replay/collision paths fail closed. Maintain immutable audit receipts and prevent disclosure in errors.
4. **DSA workspace:** draft, submission, resend/cancel/status UX with accessibility and bounded disclosure; do not show a functional Create button until the owner endpoint and physical acceptance exist.
5. **Acceptance:** pinned .NET 10.0.401 locked restore, tests, formatter for exact paths, physical PostgreSQL privileges/isolation/restart, configured invitation-delivery verification, installed Chrome end-to-end, secret/privacy scan and exact-head CI. No local state or Docker volume cleanup.

## Relationship to other work

- PR #275 is the separate P0-A admin-owned *existing People identity* Customer linking journey.
- PR #277 is UI first-use guidance only.
- Issue #278 tracks P0-B and issue #279 tracks the dependent P1-C handoff.
- Issue #276 remains deferred repository-wide formatting debt. No quality or security gate is disabled by this unit.

**Merge status: NO-GO** pending actual tests, owner integration, full P0-B acceptance and documented governance decision.
