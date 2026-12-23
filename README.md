# Monergy Application

`monergy-application` is the bounded product monorepo defined by the accepted
MWP-02-D05 engineering-platform baseline. Accepted MWP-03-D03 implements the
eight canonical VS-02 Evidence-to-Financial-Truth Features. Accepted
MWP-03-D04 completes the Financial Profile Authority Expansion across seven
READY Features, using provider-neutral reference adapters restricted to LOCAL
and CI / EPHEMERAL execution.

## Current state

- Accepted foundation: MWP-03-D03 and MWP-03-D04 Accepted / Complete at SIMULATOR
- MWP-03-D05 — Accepted / Complete at SIMULATOR — six Features and CID-037 through CID-041
- D05 frontend business change: NONE REQUIRED BY D05 FEATURE SCOPE
- MWP-03-D06: Integration Gateway Core implementation candidate at SIMULATOR — exactly six Features, consuming CID-007/CID-011 and realizing CID-015–CID-018
- D06 frontend business change: NONE REQUIRED BY D06 FEATURE SCOPE
- MWP-03-D07: Authorized Search & Provenance Retrieval implementation candidate at SIMULATOR — exactly five Features, consuming CID-007/CID-023/CID-024/CID-033–CID-036/CID-039 and realizing CID-042/CID-043/CID-044/CID-046
- D07 frontend reference experience: lazy-loaded `/search`, explicitly labeled `REFERENCE · LOCAL / CI ONLY`
- Architecture basis: Monergy Architecture Baseline v1.0
- MWP-03-D08: Trusted Financial Summary, Drill-Down & Export implementation candidate at SIMULATOR — exactly three READY Features, consuming CID-022/CID-030/CID-033/CID-038/CID-039/CID-048/CID-061 and realizing CID-051/CID-052/CID-053
- D08 product reference experience: lazy-loaded `/reports`, explicitly labeled `REFERENCE · LOCAL / CI ONLY`; conditional summary, goal/explanation, formal-pack, and notification Features remain excluded
- MWP-03-D09: Persistent Relational Data Foundation candidate; durable PostgreSQL/S3-compatible persistence for the existing Evidence, Financial Profile, Financial Rules, Reporting, and Audit boundaries; no new business Feature completion
- D09 execution is restricted to LOCAL / CI_EPHEMERAL. PostgreSQL and S3-compatible storage are technology selections only; Production hosting remains NOT_SELECTED.
- MWP-03-D10: Durable Job Management & Audit Propagation implementation candidate — exactly four READY Features and the governed 18-contract footprint, with physical evidence restricted to LOCAL / CI_EPHEMERAL.
- D10 adds service-owned Job Management PostgreSQL persistence and provider-neutral outbox/inbox Audit propagation. OD-15 and Production messaging/provider decisions remain unresolved.
- MWP-03-D13: Provider-Neutral Customer Identity Boundary implementation candidate — exactly `M2-WS02-E01-F01`, realizing CID-001 through CID-004 with guarded LOCAL / CI_EPHEMERAL reference adapters.
- D13 owns canonical Customer and KYC reference state plus trusted actor translation without selecting a Production identity provider, changing CID-007, implementing session lifecycle, or adding physical persistence/frontend scope.
- Required architecture publication: `193667fc7ad4d7f919f213f9a96260afa0f09fb9`
- Backend: .NET SDK 10.0.401, .NET runtime 10.0.12, C# 14, ASP.NET Core and
  Worker Service according to accepted service responsibilities
- Frontend: Node.js 24.21.0, pnpm 12.10.0, TypeScript 6.0.3, React 19.3.0,
  Vite 8.3.0, Ant Design 6.6.3 and Tailwind CSS 4.3.3
- Hosted repository: private GitHub repository at
  `https://github.com/atlas-core-platform/monergy-application`
- Hosted CI: GitHub Actions configured for D01-D10 gates and evidence
- Governance: GitHub Free exception accepted; branch protection is
  `NOT_IMPLEMENTED — GITHUB FREE PLAN LIMITATION`; CODEOWNERS is advisory and CI
  fails the lightweight merge-integrity check for direct pushes to `main`
- Bootstrap exception: the reviewed initial baseline was published directly to
  establish `main`; normal pull-request flow remains mandatory once protection
  is available
- Deployment: none
- VS-02: implementation accepted at `SIMULATOR` — 8/8 Features, 14/14
  compatibility-evidenced contracts, 5/5 service boundaries
- D04: implementation accepted at `SIMULATOR` — 7/7 Features and the exact
  applicable CID-030 through CID-036 set (7/7); CID-031, CID-033, CID-034 and
  CID-035 overlap the accepted D03 set, so the D03/D04 union is 17 rather
  than 21; Financial Profile Service owns authority and Audit participates only
  through governed fact events
- D05 adds five contracts to that union: 22 distinct contracts, with consumed
  CID-032/CID-033 counted only once. The program has 8 D03 + 7 D04 + 6 D05
  accepted implementation Features at SIMULATOR; this is not full VS-03 completion.
- Achieved integration-evidence level: `SIMULATOR` through non-production
  reference adapters; no provider sandbox or Production compatibility claim

## D05 application acceptance boundary

The initial acceptance head `e669bf248ac2a8f362c538cbddf2e2d5a65174ef` failed both
fresh hosted workflows (`35474527894`, `35474529730`); those failures and earlier
`35471222663` remain FAIL. [The bounded lifecycle remediation](build/governance/d05-frontend-lifecycle.md)
changes test-clock ownership only, preserves business behavior/dependencies, and
requires a fail-fast twenty-execution Linux probe before renewed full verification.
Its native watcher-port diagnostic is retained separately, not claimed fixed.

`build/governance/d05-acceptance.json` records the exact CTO-reviewed candidates,
Feature/contract union, prior run/artifact identities and explicit limits. The
original `d05-scope-lock.json` remains the reviewed candidate scope, not a mutable
acceptance record. Fresh local and hosted evidence must identify the new
application acceptance commit; reviewed-candidate runs are not substituted.

Application PR #3 and architecture PR #9 remain draft and unmerged. Architecture
closure is not authorized in this step. The approved architecture branch base
`866c05122a0823d38dcaf243d3164b5b2b0947d9` is distinct from requirements baseline
`5e7fb1cc9a56cc7b0411640bbb63c13c02c83657`. Its known 390-line local source append
is explicitly excepted from clean-worktree preflight, must remain untouched and
uncommitted, and is not accepted architecture evidence. The exception expires
after this application-acceptance step; the existing provenance stash is untouched.

SG-01 remains READY; SG-02 CONDITIONALLY_READY; SG-03/SG-04 BLOCKED. VS-03 remains
CONDITIONALLY_READY and OD-08/C-10 remain open. `engineering.sum` and
`engineering.ratio` are verification fixtures, not approved client financial
methodology, formulas or rounding policy. Reference persistence and outbox state
are not durable, and no provider or persistent environment is selected.

The reviewed OCI set contains 120 inherited findings (108 Medium, 12 Negligible;
zero Critical/High), unchanged from D04. Six unique Medium fixes are available
but not installed. Retained run 35471222663 remains FAIL despite subsequent
successful independent evidence. Recurrence of its frontend teardown defect or
any vulnerability finding delta requires STOP and CTO review, not retries until green.

D01-TD-01 is resolved by D02-PT-01 through D02-PT-05. D01-TD-02 remains
resolved through GitHub, GitHub Actions, advisory CODEOWNERS and the accepted
GitHub Free governance exception. D01-TD-03 is resolved by D02-PT-06 through
D02-PT-08. Physical cloud, database, broker, storage, search, OCR, AI, identity,
secret-manager and orchestration products remain deliberately unselected.

The pre-existing `Monergy/Application/monergy-poc` and `Prototype` folders are
outside this repository and are intentionally untouched. They are not treated as
accepted implementation inputs.

## Candidate verification

The D06 candidate adds a provider-neutral connector boundary, current
authorization/consent checks on initial execution, replay and retry,
idempotent/concurrent replay handling, explicit rate-limit/failure/unknown
outcomes, a bounded circuit, derived health and semantic telemetry. It selects
no provider, database or broker and does not claim sandbox, UAT or Production
evidence. Run `build/verify-integration-gateway-core.ps1` and the isolated
`Monergy.IntegrationGateway.Tests` project during the governed verification
step.

The D07 candidate adds authorized derived/rebuildable document, financial and
deterministic semantic reference indexes. Search results retain authoritative
owner, source, provenance and calculation-lineage references. OD-14 and
retrieval-freshness semantics remain unresolved; no AI/model, provider, physical
search store, vector database, database or broker is selected.

Run from the repository root:

The D08 candidate adds an authorized basic report, source/evidence/provenance/
calculation-lineage drill-down, deterministic JSON reference export, and
ReportGenerated audit-compatibility evidence. Reporting owns only report identity,
lifecycle, output metadata, and source association. It selects no provider,
database, object store, broker, AI/model, formal report format, delivery channel,
or deployment target; C-10, C-11, C-14, and OD-08 remain unresolved.

The D12 candidate realizes exactly `M2-WS03-E02-F03` at `SIMULATOR` through
CID-026 `ReprocessDocument` and CID-029 `DocumentProcessingFailed`. A new
operation is linked to a terminal predecessor and exact Evidence-owned immutable
version. Customer-scoped semantic idempotency prevents duplicate extraction and
terminal intent; CID-025 retry remains separate. State and terminal event intent
commit atomically in the in-memory reference adapter. Run the isolated D12 test
project and `build/verify-document-reprocessing.ps1`; this is not acceptance,
durable persistence, provider compatibility, financial reconciliation, or a
deployment claim. At D12 acceptance time, D11 remained frozen with acceptance
deferred and its security failure retained. Current governance records D11 as
Accepted / Complete after post-D12 reconciliation; this does not rewrite the
D12-era evidence statement.

The D13 candidate realizes exactly `M2-WS02-E01-F01` at
`SIMULATOR / LOCAL / CI_EPHEMERAL` through CID-001 through CID-004. It adds a
replaceable provider-neutral authentication port, deterministic guarded adapter,
owner-local Customer/KYC authority, typed semantic idempotency, strict wire
tests, customer isolation, and safe correlation telemetry. Run the isolated D13
test project plus `build/verify-customer-identity-boundary.ps1`. This is not
Trusted Session Lifecycle, Production provider compatibility, physical
persistence, frontend login, event realization, deployment, or acceptance.

```powershell
./build/Invoke-Toolchain.ps1 -Task Verify
```

The D09 candidate replaces reference persistence behind exactly five accepted service boundaries with service-owned PostgreSQL databases and an S3-compatible Evidence content store. Each database has separate owner/migrator and runtime roles; Evidence, Financial Profile, Financial Rules, and Reporting persist governed event intent through a transactional outbox. Run `build/d09/Invoke-D09Persistence.ps1 -Reset` for the real LOCAL/CI migration, isolation, adapter-reconstruction, object-versioning, SHA-256, and retained-volume restart evidence. This is not Production recovery evidence.

The task surface performs locked restore, formatting, lint, strict type checks,
build, tests, security evidence, packaging, acceptance-evidence manifest checks,
and D01/D02/D03/D04/D05 verification. Generated evidence stays under ignored `.artifacts/`. OCI
packaging is `BLOCKED`, not `PASS`, when a Linux Docker engine is unavailable.
The hosted workflow supplies the approved Linux evidence path: it builds all
twelve images without pushing, records image digests, generates image CycloneDX
SBOMs, runs fail-closed Grype scans, and uploads only evidence. Nothing in D03
represents UAT, Production, provider-compatibility, publication, or deployment
evidence. The VS-02 browser route remains unchanged. Frontend business change:
NONE REQUIRED BY D04 FEATURE SCOPE.

## Docker Desktop UAT

Run the connected administration workspace locally with persistent tenant policy, C&I sessions/identities and canonical Audit. See [local UAT setup and acceptance journey](build/uat/README.md). The service view distinguishes implemented operations from scaffolds and keeps Production readiness explicit.
