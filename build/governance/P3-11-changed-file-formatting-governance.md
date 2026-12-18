# P3-11 formatting governance — temporary bounded candidate policy

**Decision:** CTO approved implementation of a strict changed-C#-file formatter gate on 2026-12-02. This authorizes CI policy implementation, **not** a product or CI bypass and **not** merge.

## Format gate

Candidate readiness invokes `build/ci/Invoke-ChangedCSharpFormat.ps1` with the trusted `merge-base(origin/main, candidate-head)` from impact classification, verifying the actual checked-out head and its ancestry before deriving NUL-delimited Git paths. Every C# file added, modified or renamed in the complete candidate range must exist in the checkout and pass the exact .NET **10.0.401** `dotnet format whitespace Monergy.Application.slnx --verify-no-changes --no-restore --include ...` check. A formatter, Git, SDK, path or output error fails the job. Deletions are not formatted. The gate emits the checked paths and exact commit range in `.artifacts/ci/changed-csharp-format.json`.

`build/ci/Test-ChangedCSharpFormat.ps1` exercises renamed, new, deleted, spaced and unrelated paths; malformed and mismatched revisions; missing files; and a deliberately badly formatted real C# fixture that must fail with the pinned CLI. The universal and owner-integration lanes use the same gate. Owner-integration checkout fetches full ancestry.

Existing frozen restore, Prettier, `git diff --check`, ESLint, analyzer/build, architecture, security, selected service, persistence, browser, Docker UAT, OCI and Candidate readiness checks are **unchanged**. No `continue-on-error`, blanket suppression or skipped Candidate job is allowed. The existing `Invoke-Toolchain.ps1 -Task FormatCheck` remains a full-repository check for explicitly invoked local quality assessments; this policy only changes the governed Candidate formatting lane.

## Repository-wide debt visibility

The clean `main` formatting debt reported by exact local evidence is 73,149 whitespace diagnostics in 315 unchanged files. **This reported count must be remeasured with an auditable exact-SHA baseline artifact; it is not a passed full formatter gate.**

`.github/workflows/format-baseline-audit.yml` provides an independent manual full-clean-`main` audit. It uses the pinned SDK, locked restore, full `dotnet format whitespace --report`, an explicit debt-vs-clean status and durable artifacts. A nonzero formatting result in this *independent diagnostic audit* is reported as debt; any unexpected tool or missing-report failure breaks the audit. Run it after policy integration and at periodic governance review. The separate repository-wide cleanup issue **#276 remains OPEN**.

Exit criterion for restoring the original strict universal format gate: clean `main` baseline has no violations, the full-repository formatter executes cleanly, and a reviewed policy PR removes the temporary changed-file exception.

## Merger constraints

PR #275 and PR #277 may be integrated into a clean temporary branch only after this policy PR and its self-tests are reviewed, the exact-head Candidate readiness workflow completes with all required checks successful, and CTO separately approves merges. Candidate #277 has updated head `18429d6ca2bc877f435ecf6622611ecb2eec819a`. The incomplete #280 P0-B prospect policy and #279 P1-C advisor handoff remain out of this release scope.

No GitHub Actions run, local test outcome, physical receipt, or merge is asserted by this document.
