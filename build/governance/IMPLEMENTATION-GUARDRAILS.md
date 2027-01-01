# Monergy implementation and fix guardrails

Approved CTO delivery governance — 2026-12-29.

## Mandatory pre-implementation checklist

Before modifying source, review the canonical requirements, tracker, System Expert and the
existing implementation at the exact current source identity. Record the smallest affected
scope: requirements, owner services, contracts, API routes, persistence and privileges,
frontend consumers, mocks/fixtures, existing tests and release controls. Explicitly identify
unaffected services and why they need no routine local rerun.

Treat every new or changed API operation, method, response schema, lifecycle or authorization
rule as a trigger to inspect existing unit, integration and browser fixtures for that owner.
Review wildcard intercepts, catch-all response mocks and request-count assertions. Update
affected fixtures in the same increment as implementation, with correct method/path, response
shape, and negative authorization cases. A test of sign-in counts actual authentication
requests, not all requests to the identity service. Never make an unverified endpoint succeed
via a broad mock.

## Mandatory local acceptance

1. Run the affected existing tests and new focused tests against the final source candidate.
   When a browser-facing contract changes, run the affected Playwright journeys and the
   governed browser regression selection locally. Check applicable owner-backed selections
   when a live Gateway rather than a frontend preview is involved.
2. Preserve assertions, negative cases, tenant boundaries, authorization, Consent, credentials,
   audit and persistence. Do not increase timeouts, skip tests, loosen gates or suppress
   vulnerabilities simply to pass. Diagnose before changing source. Remove genuinely
   duplicate/obsolete tests only in a separately reviewed change with equivalent coverage.
3. Verify changed-file formatting, lint/typecheck where relevant, locked dependencies,
   affected build and exact source identity. Store evidence with command, result, candidate
   HEAD/tree and any limitations. Reuse earlier evidence only when scope and source
   equivalence are documented; avoid repeating unrelated suites or physical journeys.
4. For real product behaviour, confirm the supported UI journey with authorized persona
   credentials; distinguish mock-based tests from physical acceptance. Do not use direct
   database edits or authentication bypass as substitutes.

- Time-sensitive tests must not depend on hard-coded future dates remaining valid indefinitely. Use controlled clocks or relative temporal fixtures and preserve explicit expiry-boundary coverage.
- Salary-slip period dates derived from an explicit payroll month and year are reporting dates. Preserve an unknown payment date unless the document explicitly supplies it. Retain original OCR provenance and require customer confirmation before financial adoption.
- Resolve currency from authoritative document evidence or an available governed default. Contextual and default suggestions require confirmation. Conflicting or ambiguous evidence requires explicit selection. Never infer currency from employer identity or substitute annual or year-to-date amounts for current-period net pay.

## Closure and controlled publication

- Synchronize the canonical tracker and System Expert with exact source identities,
  impact assessment, results and outstanding risks. Preserve independent LOCAL, SYNC,
  MERGE and DELIVERY decisions. Do not claim success on an unexecuted gate.
- No routine GitHub Actions during development. Publish only after the bounded local
  qualification; use GitHub Actions for required release qualification of the exact head.
  If CI fails, read the failing log, reproduce the cause locally, fix the minimum scope,
  and requalify the affected gates before publishing. Do not blind-rerun or expand scope.
- Keep business work separate from unrelated maintenance. No new product increment
  until prior integration and normal application verification are complete, unless the
  CTO explicitly approves an exception.
- Preserve existing profiles, databases, credentials, evidence and local work.
  Do not create unnecessary branches/worktrees. Use the approved primary checkout
  and existing review branch. Stop for genuine conflicts or missing prerequisites.

## Required line for every Codex implementation/fix assignment

"Before starting, review and follow AGENTS.md and
build/governance/IMPLEMENTATION-GUARDRAILS.md. Identify and reconcile affected existing
tests and API/browser fixtures with the implementation, run the affected LOCAL gates
against the final source, and report exact evidence before publication or closure."

This rule applies to fixes as well as features, and does not waive required release controls.
