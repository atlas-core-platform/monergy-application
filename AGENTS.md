# Monergy — CTO Delivery Governance

Before starting any implementation or fix, review and follow
[Implementation guardrails](build/governance/IMPLEMENTATION-GUARDRAILS.md).
Identify and reconcile affected existing tests and API/browser fixtures with the implementation,
run affected LOCAL gates against the final source, and report exact evidence before publication
or closure.

Follow the canonical functional delivery tracker and System Expert. Preserve the existing
security, isolation, persistence, credential and release controls. LOCAL-first verification,
exact source synchronization and separate LOCAL/SYNC/MERGE/DELIVERY decisions are mandatory.
