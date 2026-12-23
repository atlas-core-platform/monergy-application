import type {
  AuditEntry,
  AuditPage,
  OperationalOutcomeSummary,
  SignInSecuritySummary,
} from './AuditLog';
export const actions = [
  'LOGIN',
  'CONSENT_GRANT',
  'CONSENT_REVOKE',
  'DOCUMENT_UPLOAD',
  'DOCUMENT_VIEW',
  'DOCUMENT_UPDATE',
  'REPORT_GENERATION',
  'JOB_RECOVERY',
  'DATA_EXPORT',
  'API_ACCESS',
  'DOMAIN_EVENT',
];
export const outcomes = [
  'REQUESTED',
  'HTTP_SUCCEEDED',
  'HTTP_FAILED',
  'ACCEPTED',
  'UNKNOWN',
  'RECORDED',
];
const id = (x: string) => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/.test(x);
const date = (x: string) => Number.isFinite(Date.parse(x)) && Date.parse(x) >= 0;
const nullable = (x: string | null) => x === null || (typeof x === 'string' && id(x));
const text = (x: string) =>
  typeof x === 'string' && x.length > 0 && x.length <= 100 && !/[\p{Cc}]/u.test(x);
export const label = (x: string) =>
  (
    ({
      HTTP_SUCCEEDED: 'HTTP response succeeded',
      HTTP_FAILED: 'HTTP response failed',
      REQUESTED: 'Requested',
      ACCEPTED: 'Accepted for processing',
      UNKNOWN: 'Outcome unconfirmed',
      RECORDED: 'Domain event recorded',
      JobStarted: 'Job started',
      JobCompleted: 'Job completed',
      JobFailed: 'Job failed',
    }) as Record<string, string>
  )[x] ?? x.replaceAll('_', ' ').toLowerCase();
const entryKeys = [
  'tenantId',
  'evidenceId',
  'requestId',
  'phase',
  'actorId',
  'actorType',
  'customerId',
  'action',
  'source',
  'resourceType',
  'resourceId',
  'documentId',
  'occurredAt',
  'recordedAt',
  'outcome',
  'reason',
  'correlationId',
  'sourceContractId',
  'ipAddress',
  'device',
];
export function validAuditEntry(r: AuditEntry, tenant: string) {
  return (
    Object.keys(r).every((k) => entryKeys.includes(k)) &&
    r.tenantId === tenant &&
    id(r.evidenceId) &&
    nullable(r.requestId) &&
    ['REQUESTED', 'RESULT', 'DOMAIN'].includes(r.phase) &&
    nullable(r.actorId) &&
    ['USER', 'UNAUTHENTICATED', 'UNRECORDED'].includes(r.actorType) &&
    nullable(r.customerId) &&
    actions.includes(r.action) &&
    text(r.source) &&
    text(r.resourceType) &&
    nullable(r.resourceId) &&
    nullable(r.documentId) &&
    date(r.occurredAt) &&
    date(r.recordedAt) &&
    outcomes.includes(r.outcome) &&
    text(r.reason) &&
    nullable(r.correlationId) &&
    nullable(r.sourceContractId) &&
    r.ipAddress === null &&
    r.device === null
  );
}
export function validAuditPage(p: AuditPage, tenant: string) {
  return (
    Object.keys(p).every((k) =>
      ['tenantId', 'items', 'nextCursor', 'matching', 'coverage'].includes(k),
    ) &&
    p.tenantId === tenant &&
    Array.isArray(p.items) &&
    p.items.length <= 50 &&
    p.items.every((r) => validAuditEntry(r, tenant)) &&
    new Set(p.items.map((r) => r.evidenceId)).size === p.items.length &&
    Number.isSafeInteger(p.matching) &&
    p.matching >= p.items.length &&
    (p.nextCursor === null ||
      (p.items.length === 50 && p.nextCursor === p.items.at(-1)?.evidenceId)) &&
    typeof p.coverage === 'string' &&
    p.coverage.length <= 1000
  );
}
export function validSignInSecuritySummary(r: SignInSecuritySummary, tenant: string) {
  return (
    Object.keys(r).every((k) =>
      [
        'tenantId',
        'observedAt',
        'windowStartedAt',
        'windowMinutes',
        'failedAttempts',
        'reviewThreshold',
        'state',
      ].includes(k),
    ) &&
    r.tenantId === tenant &&
    date(r.observedAt) &&
    date(r.windowStartedAt) &&
    r.windowMinutes === 15 &&
    Number.isSafeInteger(r.failedAttempts) &&
    r.failedAttempts >= 0 &&
    r.reviewThreshold === 5 &&
    ['NO_CURRENT_SIGNAL', 'REVIEW_NEEDED'].includes(r.state) &&
    r.state === (r.failedAttempts >= r.reviewThreshold ? 'REVIEW_NEEDED' : 'NO_CURRENT_SIGNAL') &&
    Date.parse(r.observedAt) - Date.parse(r.windowStartedAt) === r.windowMinutes * 60_000
  );
}
export function validOperationalOutcomeSummary(r: OperationalOutcomeSummary, tenant: string) {
  return (
    Object.keys(r).every((k) =>
      [
        'tenantId',
        'observedAt',
        'windowStartedAt',
        'windowMinutes',
        'unconfirmedOutcomes',
        'reviewThreshold',
        'state',
      ].includes(k),
    ) &&
    r.tenantId === tenant &&
    date(r.observedAt) &&
    date(r.windowStartedAt) &&
    r.windowMinutes === 15 &&
    Number.isSafeInteger(r.unconfirmedOutcomes) &&
    r.unconfirmedOutcomes >= 0 &&
    r.reviewThreshold === 1 &&
    ['NO_CURRENT_SIGNAL', 'REVIEW_NEEDED'].includes(r.state) &&
    r.state ===
      (r.unconfirmedOutcomes >= r.reviewThreshold ? 'REVIEW_NEEDED' : 'NO_CURRENT_SIGNAL') &&
    Date.parse(r.observedAt) - Date.parse(r.windowStartedAt) === r.windowMinutes * 60_000
  );
}
