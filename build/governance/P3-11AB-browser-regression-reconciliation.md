# P3-11A/B — bounded browser regression reconciliation

Date: 2026-12-17. Status: **prepared for LOCAL requalification, not accepted or mergeable by governance**.

## Evidence and scope

Application PR #285 exact observed HEAD `db63a6d6a62d372046d30ede40dcf6f3464e9771`, tree `6524c3cfd2df4cca9d6455dcc1ea1afb756e2a7d`. The supplied Windows BrowserTest transcript reports 10/40 passing and 30/40 failing at this HEAD. The transcript uses Vite preview without a fresh build; the built bundle identity is unverified. All failures must be reconciled, not waived. Historical P3-11A/B physical acceptance evidence is retained, not promoted to this new source identity.

Confirmed source differences:

- Trusted tenant entry and sign-in method discovery precede local-key entry. The shared fixture now supplies public state explicitly and returns 403 for each unauthorized persona context; authorized context remains a journey-specific owner response. This prevents fallback to a real local owner for workspace discovery.
- The normal platform administration /operations entry uses platform credentials, not a tenant key. Public shell isolation remains asserted.
- WorkspaceSessionProvider redirected every successful admission to the workspace root, even after verifying authority for the originally requested deep link. Preserve the requested route and query if it already belongs to the verified workspace; cross-workspace navigation still redirects.
- T1-117 (commit b00ce523f7d4843115356f67f0d6fbba0458e780) explicitly retains a valid tenant session after feature-owner HTTP 503. The browser assertions retain failed-record removal, visible errors and retry; 401 and revoked-authority 403 still clear protected content. An uncertain onboarding operation must not replay and must recover its original ID after an independent offline/reconnect event.
- D07/D08 normal customer routes now use authorized lexical search and Reporting owner job scheduling, status and readback rather than historical reference simulator contracts. Verify scoped requests, provenance, source navigation and owner-export bytes/hash.
- Browser verification builds from current source and uses a separate non-reused preview on loopback port 4175. Normal Docker UAT port 4173 is untouched.
- Add one multi-workspace authorization choice/deep-link regression. The expected mocked browser suite contains 41 tests; no existing browser journey is skipped or deleted.

## Verification boundary

Source snapshots matched their exact GitHub blob identities. Patch whitespace and TypeScript syntax parsing passed in isolated scratch. A fixture-handler exercise covered all ten workspace-discovery contexts, dynamic persona authorization, tenant entry, three availability flags and disabled tenant setup. A navigation-policy exercise covered same-area and cross-area routing. These are **not** the application typecheck, Playwright run, or physical acceptance.

The execution workspace lacks the exact pinned dependencies and access to the Windows verification worktree, PostgreSQL/Docker profiles and existing credentials. The application must be typechecked, the complete 41-test mocked browser suite executed, and the affected normal owner-backed journeys requalified on the actual candidate. Any further failures must be classified against their approved requirements, not suppressed. No source acceptance, canonical tracker acceptance update, System Expert source-lock promotion, GitHub Actions dispatch or merge is authorized solely by this preparation.

After LOCAL PASS, reconcile the actual source/tree and tracker digest to System Expert PR #218 and requalify its model. The prior System Expert delta names Application `99aae59204408743598fe8a3eaceb02c71c7c3d0`, not the currently observed Application head. Access Management PR #33 remains an upstream dependency. Retain historical acceptedThrough=T1-06 and Business accepted=0; P3-11C remains PLANNED_NOT_STARTED.

## Second LOCAL checkpoint — 2026-12-17

The supplied Windows PowerShell transcript for reconciliation commit `e6e8ad81f8e1a3f3c17d1cbdf1ed8b70f4a1a6f2`, tree `f1315d71a712f62f3af6f0c0a80d16771264249d`, reports a clean fast-forward, passing application typecheck, fresh Vite build/preview on port 4175 and **33 passed / 8 failed (41 total)**. This is user-reported LOCAL evidence for that exact source, not a new acceptance decision. The added multi-workspace test and D07/D08 journeys passed.

All eight failures stopped at stale UX text or strict locator ambiguity: feature-owner 503 retry, uncertain onboarding alert, restricted calculation heading, advisor heading, role-change warning, two revision-consistent reloads (409 and 500), and individual access editing. Reconcile these with the currently implemented UX while retaining the negative data visibility, operation ID/no replay, revision/pagination, exact bounded write payload, and review-before-commit checks. Product workspace test sessions also explicitly mock the read-only access-request overview to prevent accidental proxy calls to a real local access owner. This second patch contains no production application, workflow, dependency, or approved-requirement change; no tests are skipped or deleted.

The second patch requires a fresh LOCAL typecheck and full 41-test browser result at its own exact HEAD; it is not itself LOCAL GO. System Expert/tracker synchronization and controlled integration remain pending, with P3-11C held. No GitHub Actions should be dispatched for this routine requalification.

## Final browser checkpoint — 2026-12-17

The supplied Windows transcript reports a clean fast-forward to `462f5c8a7d1ce4c67a20720339c8c331056900e7`, tree `daa5e69ecd34d8f6a6f25db3e801b9abd2c59edb`, and successful Customer Web typecheck and complete BrowserTest: **41 passed, 0 failed (1.8 minutes)**. The controlled implementation task reported completion. The exact configuration requires a fresh build before its separate preview, and no test was skipped from the original baseline. The browser regression blocker is resolved; owner-backed physical qualification of the final candidate remains pending. Historic A/B acceptance, P3-11C hold and global acceptance boundaries are unchanged. A subsequent commit may update only this receipt and the canonical delivery tracker; its runtime/test inputs must be byte-identical to the tested source.
