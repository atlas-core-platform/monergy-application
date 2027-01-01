# UAT-C03-DEF-001 — Salary slip recognition and review

## Scope and decision

LOCAL qualification is partial. The supplied PDF was tested with the production extractor and pinned native tools in a network-disabled disposable container. Original DOC-04 has not been independently identified. No Production, business or merge acceptance is claimed.

## Root cause

The baseline classifier required an exact supported title and did not recognize a complete English payroll-month heading. The legacy salary extractor also required an explicit pay date and currency. The supplied sample rendered and OCR completed, but it did not provide the required explicit date or currency labels. These are distinct classification and extraction boundaries. The original DOC-04 may have a different cause.

## Correction

The classifier accepts bounded month/year headings while retaining title position, confidence and ambiguity checks. Existing classification versions remain readable. A salary title with an explicit payroll month and year can produce a provisional net-pay review candidate. The period start and end are derived. A reviewed period end is the reporting effective date when the payment date is unknown. An explicit payment date remains separately identified.

The candidate retains the evidence version, source location, OCR confidence, extracted amount, date basis and currency basis. Explicit currency codes, unambiguous symbols and labelled document context are resolved conservatively. Conflicting or ambiguous currency remains unresolved. The existing owner contracts do not expose an authoritative organization or customer currency default, so no default is inferred. Customer selection and confirmation are required before adoption. The review records the original candidate and confirmed values in financial provenance.

Only a single clearly labelled current-period net-pay figure is eligible. Annual salary and year-to-date values are not substituted. Ambiguous amounts, conflicting periods and unsupported layouts fail closed. No new OCR engine, external provider or database migration was introduced.

## Evidence

- Deterministic .NET classification and review selection: 58/58 PASS.
- Offline native OCR/PDF and review selection: 49/49 PASS. Includes existing fictional PNG and PDF baseline fixtures and owner HTTP checks.
- Affected EvidenceExperience and review UI tests: 117/117 PASS. TypeScript, scoped ESLint and Gateway Release build passed.
- Owner, security and reviewed-source tests: 27/27 PASS. Governed architecture tests: 64/64 PASS. Scoped C# and Prettier formatting and diff checks passed.
- Installed Chrome against the retained LOCAL profile: fictional PDF upload and extraction passed. The review showed unknown payment date, required confirmation and currency selection, made no financial write before confirmation, and made one successful write afterward.
- Supplied PDF: offline production extraction returned one valid review candidate and zero automatic facts. The payment date and currency remained unknown. No original content or values were retained in this evidence.
- DOC-01 through DOC-03 retain their previously reported results. The exact original DOC-04 still needs its local path and comparison.

## Preservation and remaining work

The existing profile and its four named volumes were retained. The browser checks created fictional uploads and one explicitly confirmed fictional financial fact in the LOCAL profile. Existing data and credentials were preserved. No reset or volume removal was performed.

Provide the original DOC-04 locally to establish whether it matches the supplied sample and verify its precise boundary. A governed currency-default source is needed before default suggestions can be used. SYNC records describe the local candidate only. MERGE and DELIVERY remain unauthorized. acceptedThrough=T1-06 and Business accepted=0 remain unchanged.
