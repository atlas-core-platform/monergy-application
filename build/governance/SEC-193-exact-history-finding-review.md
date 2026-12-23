# SEC-193 — Exact historical Gitleaks finding review

Issue #283 reviewed the five redacted findings from Candidate readiness run #193. No secret values were copied into this record or the machine-readable baseline.

| Commit     | Path                                                                                                                     | Rule              | Line | Classification                          | Rotation       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------- | ---: | --------------------------------------- | -------------- |
| `0ce33a13` | `tests/persistence/Monergy.AccessIntegration.Tests/ProductAuditCaptureTests.cs`                                          | `generic-api-key` |   50 | Synthetic non-authenticating test value | Not applicable |
| `da2f3f6e` | `build/governance/MONERGY-ASSISTANT-01B-CANDIDATE-DEPENDENCIES.json`                                                     | `generic-api-key` |    7 | Immutable source identity               | Not applicable |
| `da2f3f6e` | `build/uat/dependencies/source/src/Monergy.AccessManagement/PlatformAuthorization/PostgresPlatformAuthorizationStore.cs` | `generic-api-key` |   63 | SQL identifier                          | Not applicable |
| `94b033bc` | `build/demo/persona-videos/record-persona-demos.mjs`                                                                     | `generic-api-key` |   16 | Immutable source identity               | Not applicable |
| `92eeba9c` | `build/governance/t1-66-reviewed-loan-records.md`                                                                        | `generic-api-key` |   67 | Governance prose                        | Not applicable |

All four commits are ancestors of the governed `main` history. No finding authenticates to a retained, external, or production-like system, so revocation or rotation would not improve security and is not claimed.

## Current-tree remediation

The candidate tree is exception-free:

- the test fixture constructs its non-authenticating value from bounded fragments;
- commit identities use source-identity terminology that cannot be confused with a credential assignment;
- the SQL layout correction is owned upstream by Access Management draft PR #33 and the Application bundle pins its exact commit/tree/blob;
- demo evidence retains the same public commit identity under non-credential terminology; and
- governance prose avoids a credential-like assignment shape without changing its meaning.

The Application does not silently alter the immutable Access Management bundle. Its 57-file manifest remains exact against the upstream security candidate.

## Approval and enforcement

- Review authority: Monergy issue #283 local security remediation.
- Review status: `APPROVED_LOCAL_SECURITY_REVIEW`.
- Scanner: Gitleaks `8.30.1`.
- Baseline scope: exactly five commit/path/rule/start-line fingerprints.
- Candidate scope: no exception. Any candidate-content finding fails.
- History scope: any added, removed, moved, reclassified, rescanned, or metadata-changed finding fails pending a new security review.
- Scanner failures, malformed reports, version drift, missing history, and missing governed ancestry fail closed.
- Adversarial regression creates disposable findings at runtime and proves new history and worktree exposures still fail.

The full Git history and the full candidate directory remain scanned. No path, rule, commit, regular expression, or configuration allowlist was added for these findings.
