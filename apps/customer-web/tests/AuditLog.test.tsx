import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuditLog } from '../src/access/AuditLog';
import type {
  AuditEntry,
  AuditPage,
  OperationalOutcomeSummary,
  SignInSecuritySummary,
} from '../src/access/AuditLog';
import { AccessApi, AccessApiError } from '../src/access/accessApi';
const initial: AuditEntry = {
  tenantId: 'T001',
  evidenceId: 'activity-one',
  requestId: 'a'.repeat(32),
  phase: 'RESULT',
  actorId: 'A900',
  actorType: 'USER',
  customerId: 'C001',
  action: 'API_ACCESS',
  source: 'Product Gateway',
  resourceType: 'api',
  resourceId: 'resource-one',
  documentId: null,
  occurredAt: '2026-10-21T01:00:00.000Z',
  recordedAt: '2026-10-21T01:00:01.000Z',
  outcome: 'HTTP_SUCCEEDED',
  reason: 'HTTP_200',
  correlationId: 'a'.repeat(32),
  sourceContractId: null,
  ipAddress: null,
  device: null,
};
let row: AuditEntry,
  calls: string[],
  fault: ((path: string) => unknown) | null,
  attentionFault: SignInSecuritySummary | null,
  operationFault: OperationalOutcomeSummary | null;
const page = (items = [row]): AuditPage => ({
  tenantId: 'T001',
  items,
  nextCursor: null,
  matching: items.length,
  coverage: 'Recorded product activity; legacy fields may be unrecorded.',
});
const signIn = (failedAttempts = 0): SignInSecuritySummary => ({
  tenantId: 'T001',
  observedAt: '2026-10-21T01:15:00.000Z',
  windowStartedAt: '2026-10-21T01:00:00.000Z',
  windowMinutes: 15,
  failedAttempts,
  reviewThreshold: 5,
  state: failedAttempts >= 5 ? 'REVIEW_NEEDED' : 'NO_CURRENT_SIGNAL',
});
const operations = (unconfirmedOutcomes = 0): OperationalOutcomeSummary => ({
  tenantId: 'T001',
  observedAt: '2026-10-21T01:15:00.000Z',
  windowStartedAt: '2026-10-21T01:00:00.000Z',
  windowMinutes: 15,
  unconfirmedOutcomes,
  reviewThreshold: 1,
  state: unconfirmedOutcomes >= 1 ? 'REVIEW_NEEDED' : 'NO_CURRENT_SIGNAL',
});
function api() {
  const value = new AccessApi({
    tenantId: 'T001',
    actorId: 'A900',
    authenticationContextId: 'admin-session',
    subjectVersion: 1,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  vi.spyOn(value, 'owner').mockImplementation(async (_owner, path) => {
    await Promise.resolve();
    calls.push(path);
    if (path.endsWith('/sign-in-attention')) return attentionFault ?? signIn();
    if (path.endsWith('/operational-attention')) return operationFault ?? operations();
    const injected = fault?.(path);
    if (injected !== undefined) return injected;
    if (path.includes('/export'))
      return {
        schemaVersion: '1.0',
        exportedAt: '2026-10-21T01:01:00Z',
        scope: 'Current filtered page only',
        page: page(),
      };
    return path.includes('/activity-one') ? row : page();
  });
  return value;
}
const view = (value: AccessApi, tenantId = 'T001', actorId = 'A900') => (
  <FoundationProvider>
    <AuditLog api={value} tenantId={tenantId} actorId={actorId} />
  </FoundationProvider>
);
beforeEach(() => {
  row = { ...initial };
  calls = [];
  fault = null;
  attentionFault = null;
  operationFault = null;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('shows organization activity with accurate response outcomes and explicit page scope', async () => {
  render(view(api()));
  expect(await screen.findByText('A900')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Audit Log' })).toBeVisible();
  expect(screen.getByText(/1 matching records/)).toBeVisible();
  expect(screen.getByText(/A submitted activity may still be processing/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Export filtered page' })).toBeEnabled();
  expect(screen.queryByText(/salary|private document|accessToken/)).not.toBeInTheDocument();
});
it('loads a fresh exact evidence detail without exposing financial data or arbitrary fields', async () => {
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect audit activity-one' }));
  expect(await screen.findByText('resource-one')).toBeVisible();
  expect(calls).toContain('local/v1/administration/audit-log/activity-one');
  expect(screen.getAllByText('Unrecorded').length).toBeGreaterThan(0);
});
it('retains missing legacy user and customer fields instead of inventing an identity', async () => {
  row = {
    ...row,
    phase: 'DOMAIN',
    requestId: null,
    actorId: null,
    actorType: 'UNRECORDED',
    customerId: null,
    action: 'DOMAIN_EVENT',
    source: 'Financial Profile Service',
    outcome: 'RECORDED',
    reason: 'FinancialFactCreated',
  };
  render(view(api()));
  expect(await screen.findByText('Financial Profile Service')).toBeVisible();
  expect(screen.getAllByText('Unrecorded')).toHaveLength(2);
  expect(screen.queryByText('A900')).not.toBeInTheDocument();
});
it('shows minimized report-job recovery evidence without implying successful report generation', async () => {
  row = {
    ...row,
    action: 'JOB_RECOVERY',
    resourceType: 'job_recovery',
    resourceId: 'report-job-one',
    customerId: 'C001',
  };
  render(view(api()));
  expect(await screen.findByText('job recovery')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Inspect audit activity-one' }));
  expect(await screen.findByText('report-job-one')).toBeVisible();
  expect(screen.getByText('HTTP response succeeded')).toBeVisible();
  expect(screen.queryByText(/private|payload|consent decision/i)).not.toBeInTheDocument();
});
it('distinguishes the gateway recovery response from the Job Management owner outcome', async () => {
  const recovery = {
    ...row,
    action: 'JOB_RECOVERY',
    resourceType: 'job_recovery',
    resourceId: 'report-job-one',
    customerId: 'C001',
  };
  const completed = {
    ...row,
    evidenceId: 'audit-job-completed',
    requestId: null,
    phase: 'DOMAIN',
    actorId: null,
    actorType: 'UNRECORDED',
    customerId: null,
    action: 'DOMAIN_EVENT',
    source: 'Job Management Service',
    resourceType: 'processing-job',
    resourceId: 'report-job-one',
    outcome: 'RECORDED',
    reason: 'JobCompleted',
    sourceContractId: 'CID-059',
  };
  fault = (path) =>
    path === 'local/v1/administration/audit-log' ? page([recovery, completed]) : undefined;
  render(view(api()));
  expect(await screen.findByText('Job completed')).toBeVisible();
  expect(screen.getByText('HTTP response succeeded')).toBeVisible();
  expect(screen.getByText('Domain event recorded')).toBeVisible();
  expect(screen.getByText('Job Management Service')).toBeVisible();
  expect(screen.getByText(/compare the requested action/)).toBeVisible();
});
it('shows a tenant-wide failed sign-in signal and applies the exact governed review window', async () => {
  attentionFault = signIn(5);
  render(view(api()));
  expect(await screen.findByText('Sign-in review needed')).toBeVisible();
  expect(
    screen.getByText(/5 failed sign-in attempts recorded in the last 15 minutes/),
  ).toBeVisible();
  expect(screen.getByText(/does not identify a person, device or network address/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review failed sign-ins' }));
  await waitFor(() => {
    expect(
      calls.some(
        (x) =>
          x.includes('action=LOGIN') &&
          x.includes('outcome=HTTP_FAILED') &&
          x.includes('from=2026-10-21T01%3A00%3A00.000Z') &&
          x.includes('to=2026-10-21T01%3A15%3A00.000Z'),
      ),
    ).toBe(true);
  });
});
it.each(['tenant', 'window', 'threshold', 'state'])(
  'fails closed on a forged sign-in %s summary',
  async (mode) => {
    const value = signIn(5);
    attentionFault =
      mode === 'tenant'
        ? { ...value, tenantId: 'T002' }
        : mode === 'window'
          ? { ...value, windowMinutes: 30 }
          : mode === 'threshold'
            ? { ...value, reviewThreshold: 50 }
            : { ...value, state: 'NO_CURRENT_SIGNAL' };
    render(view(api()));
    expect(await screen.findByText('Sign-in monitoring unavailable')).toBeVisible();
    expect(screen.queryByText('Sign-in review needed')).not.toBeInTheDocument();
  },
);
it('shows unconfirmed owner outcomes without calling them failed or completed and drills into the exact window', async () => {
  operationFault = operations(1);
  render(view(api()));
  expect(await screen.findByText('Outcome confirmation review needed')).toBeVisible();
  expect(
    screen.getByText(/1 product request has an unconfirmed owner outcome in the last 15 minutes/),
  ).toBeVisible();
  expect(screen.getByText(/Unconfirmed does not mean failed or succeeded/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review unconfirmed outcomes' }));
  await waitFor(() => {
    expect(
      calls.some(
        (x) =>
          x.includes('outcome=UNKNOWN') &&
          x.includes('from=2026-10-21T01%3A00%3A00.000Z') &&
          x.includes('to=2026-10-21T01%3A15%3A00.000Z') &&
          !x.includes('action='),
      ),
    ).toBe(true);
  });
});
it.each(['tenant', 'window', 'threshold', 'state'])(
  'fails closed on a forged operational %s summary',
  async (mode) => {
    const value = operations(1);
    operationFault =
      mode === 'tenant'
        ? { ...value, tenantId: 'T002' }
        : mode === 'window'
          ? { ...value, windowMinutes: 30 }
          : mode === 'threshold'
            ? { ...value, reviewThreshold: 5 }
            : { ...value, state: 'NO_CURRENT_SIGNAL' };
    render(view(api()));
    expect(await screen.findByText('Operational outcome monitoring unavailable')).toBeVisible();
    expect(screen.queryByText('Outcome confirmation review needed')).not.toBeInTheDocument();
  },
);
it('sends exact literal search, user, customer and UTC date filters to the owner', async () => {
  render(view(api()));
  await screen.findByText('A900');
  fireEvent.change(screen.getByLabelText('Audit search'), { target: { value: 'literal_%' } });
  fireEvent.change(screen.getByLabelText('User reference'), { target: { value: 'A900' } });
  fireEvent.change(screen.getByLabelText('Customer reference'), { target: { value: 'C001' } });
  fireEvent.change(screen.getByLabelText('Audit from'), { target: { value: '2026-10-21T01:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search and refresh' }));
  await waitFor(() => {
    expect(
      calls.some(
        (x) =>
          x.includes('search=literal_%25') &&
          x.includes('actorId=A900') &&
          x.includes('customerId=C001') &&
          x.includes('from='),
      ),
    ).toBe(true);
  });
});
it.each(['ACCEPTED', 'UNKNOWN', 'REQUESTED'])(
  'keeps %s distinct from completed business work',
  async (outcome) => {
    row = { ...row, outcome };
    render(view(api()));
    await screen.findByText('A900');
    expect(screen.queryByText('Completed')).not.toBeInTheDocument();
  },
);
it.each(['tenant', 'duplicate', 'count', 'cursor', 'identity', 'sensitive'])(
  'rejects a forged %s ledger page',
  async (mode) => {
    fault = () =>
      mode === 'tenant'
        ? { ...page(), tenantId: 'T002' }
        : mode === 'duplicate'
          ? page([row, row])
          : mode === 'count'
            ? { ...page(), matching: -1 }
            : mode === 'cursor'
              ? { ...page(), nextCursor: 'foreign' }
              : mode === 'identity'
                ? page([{ ...row, actorId: 'token=private' }])
                : page([{ ...row, privatePayload: 'private' } as AuditEntry]);
    render(view(api()));
    await waitFor(() => {
      expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
    });
    expect(screen.queryByText('A900')).not.toBeInTheDocument();
  },
);
it('fails closed on foreign fresh detail while retaining no inspected record', async () => {
  fault = (path) => (path.endsWith('/activity-one') ? { ...row, tenantId: 'T002' } : undefined);
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect audit activity-one' }));
  await waitFor(() => {
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
  });
  expect(screen.queryByText('resource-one')).not.toBeInTheDocument();
});
it('does not infer an empty ledger after an unavailable owner', async () => {
  fault = () => {
    throw new AccessApiError(503, 'AUDIT_OWNER_UNAVAILABLE');
  };
  render(view(api()));
  await waitFor(() => {
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
  });
  expect(screen.queryByText('0 matching records')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Export filtered page' })).toBeDisabled();
});
it('waits for a loaded bounded cursor before requesting the next page', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ ...row, evidenceId: 'event-' + String(i) }));
  fault = (path) =>
    path.includes('?after=')
      ? { ...page(), items: [] }
      : { ...page(rows), matching: 51, nextCursor: 'event-49' };
  render(view(api()));
  const next = await screen.findByRole('button', { name: 'Next audit records' });
  await waitFor(() => {
    expect(next).toBeEnabled();
  });
  fireEvent.click(next);
  await waitFor(() => {
    expect(calls.some((x) => x.endsWith('?after=event-49'))).toBe(true);
  });
});
it('requires explicit export review and uses the authenticated owner export endpoint', async () => {
  const create = vi.fn(() => 'blob:audit');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  render(view(api()));
  await screen.findByText('A900');
  fireEvent.click(screen.getByRole('button', { name: 'Export filtered page' }));
  expect(calls.some((x) => x.includes('/export'))).toBe(false);
  await waitFor(() => {
    expect(screen.getByText(/It is not an export of the whole ledger/)).toBeVisible();
  });
  fireEvent.click(screen.getByRole('button', { name: 'Download filtered page' }));
  await waitFor(() => {
    expect(create).toHaveBeenCalledOnce();
  });
  expect(calls).toContain('local/v1/administration/audit-log/export');
});
it('refuses foreign export metadata and never creates a download', async () => {
  const create = vi.fn(() => 'blob:audit');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
  fault = (path) =>
    path.includes('/export')
      ? {
          schemaVersion: '1.0',
          exportedAt: '2026-10-21T01:00:00Z',
          scope: 'page',
          page: { ...page(), tenantId: 'T002' },
        }
      : undefined;
  render(view(api()));
  await screen.findByText('A900');
  fireEvent.click(screen.getByRole('button', { name: 'Export filtered page' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Download filtered page' }));
  await waitFor(() => {
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
  });
  expect(create).not.toHaveBeenCalled();
});
it('discards a late response after switching administrator tenant', async () => {
  let finish: (value: AuditPage) => void = () => undefined;
  fault = () =>
    new Promise<AuditPage>((resolve) => {
      finish = resolve;
    });
  const value = api();
  const mounted = render(view(value));
  await act(async () => {
    await Promise.resolve();
  });
  const old = finish;
  mounted.rerender(view(value, 'T002', 'A901'));
  await act(async () => {
    old(page());
    await Promise.resolve();
  });
  expect(screen.queryByText('A900')).not.toBeInTheDocument();
});
