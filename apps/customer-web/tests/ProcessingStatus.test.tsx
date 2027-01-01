import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessApi, AccessApiError } from '../src/access/accessApi';
import { ProcessingStatus } from '../src/access/ProcessingStatus';
import { processingPending } from '../src/access/processingAdministrationApi';
import type {
  AdminJob,
  AttemptPage,
  CustomerLabels,
  JobChange,
  JobHistory,
  JobReceipt,
  QueuePage,
} from '../src/access/processingAdministrationApi';
const session = {
  tenantId: 'T001',
  actorId: 'A900',
  authenticationContextId: 'admin-session',
  subjectVersion: 1,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const initial: AdminJob = {
  tenantId: 'T001',
  jobId: 'job-one',
  customerId: 'customer-one',
  task: 'Document processing',
  state: 'QUEUED',
  cancellationPending: false,
  attempt: 0,
  retryCount: 0,
  replayCount: 0,
  requestedAt: '2026-10-01T09:00:00Z',
  updatedAt: '2026-10-01T09:00:00Z',
  nextAttemptAt: null,
  terminalAt: null,
  failureCode: null,
  needsOwnerReview: false,
  canRetry: false,
  canCancel: true,
  revision: 'a'.repeat(64),
};
const names: CustomerLabels = {
  tenantId: 'T001',
  items: [{ customerId: 'customer-one', displayName: 'Aisha Khan', secondaryLabel: 'Household' }],
  unavailable: [],
};
let job: AdminJob;
let receipts: JobReceipt[];
let calls: { path: string; method: string; body: unknown }[];
let administrationCalls: number;
let operationsCalls: number;
let customerCalls: number;
let fault: ((path: string, method: string, body: unknown) => unknown) | null;
let labelFault: CustomerLabels | null;
function queue(items = [job]): QueuePage {
  const counts = { queued: 0, processing: 0, completed: 0, failed: 0, retrying: 0, cancelled: 0 };
  for (const row of items) counts[row.state.toLowerCase() as keyof typeof counts]++;
  return { tenantId: 'T001', items, nextCursor: null, matching: items.length, counts };
}
function api() {
  const result = new AccessApi(session);
  vi.spyOn(result, 'customerAdministration').mockImplementation(async () => {
    await Promise.resolve();
    customerCalls++;
    return labelFault ?? names;
  });
  const processing = async (path = '', method = 'GET', body?: unknown, signal?: AbortSignal) => {
    await Promise.resolve();
    signal?.throwIfAborted();
    calls.push({ path, method, body });
    const injected = fault?.(path, method, body);
    if (injected !== undefined) return injected;
    if (method === 'POST') {
      const change = body as JobChange;
      const existing = receipts.find((r) => r.operationId === change.operationId);
      if (existing) return existing;
      const after: AdminJob = {
        ...job,
        state:
          change.action === 'retry'
            ? 'RETRYING'
            : job.state === 'PROCESSING'
              ? 'PROCESSING'
              : 'CANCELLED',
        cancellationPending: change.action === 'cancel' && job.state === 'PROCESSING',
        canRetry: false,
        canCancel: change.action === 'retry',
        replayCount: job.replayCount + (change.action === 'retry' ? 1 : 0),
        nextAttemptAt: change.action === 'retry' ? new Date().toISOString() : null,
        terminalAt:
          change.action === 'cancel' && job.state !== 'PROCESSING'
            ? new Date().toISOString()
            : null,
        revision: String.fromCharCode(98 + receipts.length).repeat(64),
      };
      const receipt: JobReceipt = {
        tenantId: 'T001',
        jobId: job.jobId,
        operationId: change.operationId,
        action: change.action,
        reason: change.reason,
        recordedBy: 'A900',
        recordedAt: new Date().toISOString(),
        before: job,
        after,
      };
      job = after;
      receipts.unshift(receipt);
      return receipt;
    }
    if (path.includes('/changes/'))
      return receipts.find((r) => r.operationId === path.split('/').at(-1));
    if (path.includes('/attempts'))
      return {
        tenantId: 'T001',
        jobId: job.jobId,
        items: [],
        nextBeforeAttempt: null,
      } satisfies AttemptPage;
    if (path.includes('/history'))
      return {
        tenantId: 'T001',
        jobId: job.jobId,
        items: receipts,
        nextBeforeId: null,
      } satisfies JobHistory;
    if (path.startsWith('/')) return job;
    return queue();
  };
  vi.spyOn(result, 'processingAdministration').mockImplementation(async (...args) => {
    administrationCalls++;
    return processing(...args);
  });
  vi.spyOn(result, 'processingOperations').mockImplementation(async (...args) => {
    operationsCalls++;
    return processing(...args);
  });
  return result;
}
const view = (
  value: AccessApi,
  tenantId = 'T001',
  actorId = 'A900',
  audience: 'administrator' | 'operations-support' = 'administrator',
) => (
  <FoundationProvider>
    <ProcessingStatus api={value} tenantId={tenantId} actorId={actorId} audience={audience} />
  </FoundationProvider>
);
async function visibleButton(name: string, container: HTMLElement = document.body) {
  // Avoid computing accessible names for unrelated table/drawer buttons. The
  // selected real control still has its exact role, name and visibility checked.
  const label = await within(container).findByText(name, { selector: 'button span' });
  const button = label.closest('button');
  if (!button) throw new Error(`Expected ${name} button.`);
  expect(button).toHaveRole('button');
  expect(button).toHaveAccessibleName(name);
  await waitFor(() => {
    expect(button).toBeVisible();
    expect(button).toBeEnabled();
  });
  return button;
}
function dialogByTitle(title: string) {
  const label = screen.getByText(title, { selector: '.ant-drawer-title, .ant-modal-title' });
  const dialog = label.closest<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error(`Expected ${title} dialog.`);
  expect(dialog).toHaveRole('dialog');
  return dialog;
}
async function findDialogByTitle(title: string) {
  const label = await screen.findByText(title, { selector: '.ant-drawer-title, .ant-modal-title' });
  const dialog = dialogByTitle(title);
  await waitFor(() => {
    expect(label).toBeVisible();
    expect(dialog).toBeVisible();
  });
  return dialog;
}
async function detail() {
  fireEvent.click(await screen.findByRole('button', { name: 'View task Document processing' }));
  const drawer = await findDialogByTitle('Task details');
  return await within(drawer).findByText('No attempts have been recorded.');
}
async function review(action: 'retry' | 'cancel' = 'cancel') {
  await detail();
  const drawer = dialogByTitle('Task details');
  fireEvent.click(await visibleButton(action === 'retry' ? 'Try again' : 'Cancel task', drawer));
  const dialog = await findDialogByTitle(
    action === 'retry' ? 'Try this task again?' : 'Cancel this task?',
  );
  fireEvent.change(within(dialog).getByLabelText('Reason'), {
    target: { value: 'Reviewed task recovery' },
  });
  fireEvent.click(within(dialog).getByRole('checkbox'));
  return dialog;
}
function lastButton(name: 'Try again' | 'Cancel task') {
  const dialog = dialogByTitle(name === 'Try again' ? 'Try this task again?' : 'Cancel this task?');
  return within(dialog).getByRole('button', { name });
}
function failed() {
  job = {
    ...job,
    state: 'FAILED',
    attempt: 1,
    canRetry: true,
    canCancel: true,
    failureCode: 'job.document-processing.owner-unavailable',
  };
}
beforeEach(() => {
  window.history.replaceState(null, '', '/access/processing');
  job = { ...initial };
  receipts = [];
  calls = [];
  administrationCalls = 0;
  operationsCalls = 0;
  customerCalls = 0;
  fault = null;
  labelFault = null;
  processingPending.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  processingPending.clear();
  window.history.replaceState(null, '', '/');
});
it('shows customer names, all required state counters and job details without financial or source credentials', async () => {
  render(view(api()));
  await detail();
  expect(screen.getAllByText(/Aisha Khan/).length).toBeGreaterThan(0);
  for (const name of ['Queued', 'Processing', 'Completed', 'Failed', 'Retrying', 'Cancelled'])
    expect(
      screen.getByText(
        (_, element) =>
          element?.textContent.startsWith(name + ':') === true && element.children.length === 0,
      ),
    ).toBeVisible();
  expect(screen.queryByText(/original-customer-session|PAN|Net worth/)).not.toBeInTheDocument();
});
it('keeps Operations Support on the bounded recovery owner without customer administration or financial data', async () => {
  render(view(api(), 'T001', 'A850', 'operations-support'));
  await detail();
  expect(operationsCalls).toBeGreaterThan(0);
  expect(administrationCalls).toBe(0);
  expect(customerCalls).toBe(0);
  expect(screen.getAllByText('Customer reference customer-one').length).toBeGreaterThan(0);
  expect(
    screen.getByText(/Customer financial information and professional decisions are not shown/i),
  ).toBeVisible();
  expect(screen.queryByText('Aisha Khan')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Find customer/i })).not.toBeInTheDocument();
});
it('requires a reason and explicit task review before recovery', async () => {
  render(view(api()));
  await detail();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel task' }));
  const button = lastButton('Cancel task');
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Reviewed' } });
  expect(button).toBeDisabled();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});
it('cancels queued work with the exact reviewed revision and saved receipt confirmation', async () => {
  render(view(api()));
  await review();
  fireEvent.click(lastButton('Cancel task'));
  expect(await screen.findByText('Task cancelled.')).toBeVisible();
  expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
    expectedRevision: initial.revision,
    action: 'cancel',
    reason: 'Reviewed task recovery',
  });
  expect(calls.some((c) => c.path.includes('/changes/'))).toBe(true);
  expect(await screen.findByText('Reviewed task recovery')).toBeVisible();
  expect(job.state).toBe('CANCELLED');
});
it('keeps running cancellation pending until worker acknowledgement', async () => {
  job = { ...job, state: 'PROCESSING', attempt: 1 };
  render(view(api()));
  await review();
  fireEvent.click(lastButton('Cancel task'));
  expect(
    await screen.findByText('Cancellation requested. We are waiting for the task to stop.'),
  ).toBeVisible();
  expect(screen.queryByText('Task cancelled.')).not.toBeInTheDocument();
  expect(await screen.findByText('Cancellation requested — awaiting worker outcome')).toBeVisible();
});
it('requests retry without claiming successful processing', async () => {
  failed();
  render(view(api()));
  await review('retry');
  fireEvent.click(lastButton('Try again'));
  expect(
    await screen.findByText(
      'Try again requested. Customer permission will be checked before the task starts.',
    ),
  ).toBeVisible();
  expect(job.state).toBe('RETRYING');
  expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
    expectedRevision: initial.revision,
    action: 'retry',
  });
});
it('reviews and retries report generation without exposing or replacing the original report intent', async () => {
  failed();
  job = {
    ...job,
    task: 'Financial report generation',
    failureCode: 'job.reporting.owner-unavailable',
  };
  render(view(api()));
  fireEvent.click(
    await screen.findByRole('button', { name: 'View task Financial report generation' }),
  );
  await screen.findByText('No attempts have been recorded.');
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  fireEvent.change(screen.getByLabelText('Reason'), {
    target: { value: 'Reviewed task recovery' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  expect(
    screen
      .getAllByRole('dialog')
      .some((element) =>
        element.textContent.includes('Financial report generation · Status: Failed'),
      ),
  ).toBe(true);
  expect(screen.queryByText(/payload|private-report|session|consent/i)).not.toBeInTheDocument();
  fireEvent.click(lastButton('Try again'));
  expect(
    await screen.findByText(
      'Try again requested. Customer permission will be checked before the task starts.',
    ),
  ).toBeVisible();
  expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
    expectedRevision: initial.revision,
    action: 'retry',
    reason: 'Reviewed task recovery',
  });
});
it.each(['COMPLETED', 'CANCELLED'])('does not offer recovery for %s', async (state) => {
  job = { ...job, state, canRetry: false, canCancel: false };
  render(view(api()));
  await detail();
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel task' })).not.toBeInTheDocument();
  expect(screen.getByText(/No recovery action is available/)).toBeVisible();
});
it('blocks uncertain outcomes from forced retry or cancellation', async () => {
  job = { ...job, state: 'FAILED', needsOwnerReview: true, canRetry: false, canCancel: false };
  render(view(api()));
  await detail();
  expect(screen.getAllByText('Owner review required')[0]).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel task' })).not.toBeInTheDocument();
});
it('searches literal job references through the owner', async () => {
  render(view(api()));
  await screen.findByRole('button', { name: 'View task Document processing' });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find task' }), {
    target: { value: 'job-one' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search tasks' }));
  await waitFor(() => {
    expect(calls.some((c) => c.path === '?search=job-one')).toBe(true);
  });
});
it('filters the required job states using server queries', async () => {
  render(view(api()));
  await screen.findByRole('button', { name: 'View task Document processing' });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Processing state filter' }));
  fireEvent.click(
    await screen.findByText('Queued', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() => {
    expect(calls.some((c) => c.path === '?state=QUEUED')).toBe(true);
  });
});
it('opens a named customer filter from Customer Management and clears it explicitly', async () => {
  window.history.replaceState(null, '', '/access/processing?customerId=customer-one');
  render(view(api()));
  expect(await screen.findByText('Customer: Aisha Khan')).toBeVisible();
  expect(calls.some((c) => c.path.includes('customerId=customer-one'))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'All customers' }));
  await waitFor(() => {
    expect(calls.at(-1)?.path).toBe('');
  });
});
it('keeps no jobs distinct from a failure to read the queue', async () => {
  fault = (path) => (path === '' ? queue([]) : undefined);
  const value = api();
  vi.spyOn(value, 'customerAdministration').mockResolvedValue({
    tenantId: 'T001',
    items: [],
    unavailable: [],
  });
  render(view(value));
  expect(await screen.findByText('There are no tasks matching this view.')).toBeVisible();
  expect(screen.getByText(/0 matching tasks/)).toBeVisible();
});
it('does not manufacture empty queue counts when the owner is unavailable', async () => {
  fault = () => {
    throw new AccessApiError(503, 'PROCESSING_UNAVAILABLE');
  };
  render(view(api()));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/0 matching jobs/)).not.toBeInTheDocument();
});
it.each(['tenant', 'customer', 'count', 'duplicate'])(
  'rejects forged queue data: %s',
  async (mode) => {
    fault = (path) =>
      path === ''
        ? mode === 'tenant'
          ? { ...queue(), tenantId: 'foreign' }
          : mode === 'customer'
            ? queue([{ ...job, tenantId: 'foreign' }])
            : mode === 'count'
              ? { ...queue(), matching: 500 }
              : queue([job, job])
        : undefined;
    render(view(api()));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'View task Document processing' }),
    ).not.toBeInTheDocument();
  },
);
it('rejects customer names from another tenant before showing the queue', async () => {
  labelFault = { ...names, tenantId: 'foreign' };
  render(view(api()));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Aisha Khan')).not.toBeInTheDocument();
});
it('shows an unavailable customer label without inventing a name', async () => {
  labelFault = { tenantId: 'T001', items: [], unavailable: ['customer-one'] };
  render(view(api()));
  expect(await screen.findByText('Customer unavailable')).toBeVisible();
  expect(screen.queryByText('Aisha Khan')).not.toBeInTheDocument();
});
it('rejects foreign job details and removes recovery actions', async () => {
  fault = (path) => (path === '/job-one' ? { ...job, tenantId: 'foreign' } : undefined);
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'View task Document processing' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Cancel task' })).not.toBeInTheDocument();
});
it.each(['attempts', 'history'])('rejects foreign %s', async (area) => {
  fault = (path) =>
    path.includes('/' + area)
      ? {
          tenantId: 'foreign',
          jobId: 'job-one',
          items: [],
          nextBeforeAttempt: null,
          nextBeforeId: null,
        }
      : undefined;
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'View task Document processing' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Cancel task' })).not.toBeInTheDocument();
});
it('preserves the exact pending operation through close and retry', async () => {
  render(view(api()));
  const dialog = await review();
  let fail = true;
  fault = (_, method) => {
    if (method === 'POST' && fail) {
      fail = false;
      throw new AccessApiError(503, 'CONNECTION_UNAVAILABLE');
    }
    return undefined;
  };
  fireEvent.click(lastButton('Cancel task'));
  const pendingTitle = await screen.findByText('Confirm the unfinished change');
  const original = calls.find((c) => c.method === 'POST')?.body;
  fireEvent.click(await visibleButton('Close review', dialog));
  const warning = pendingTitle.closest<HTMLElement>('[role="alert"]');
  if (!warning) throw new Error('Expected unfinished task change alert.');
  fireEvent.click(await visibleButton('Review change', warning));
  const reopened = await findDialogByTitle('Cancel this task?');
  fireEvent.click(await visibleButton('Check again', reopened));
  await screen.findByText('Task cancelled.');
  expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([original, original]);
  expect(receipts).toHaveLength(1);
});
it('recovers a frozen request after reauthentication by the same tenant and actor', async () => {
  const first = render(view(api()));
  await review();
  fault = (_, method) => {
    if (method === 'POST') throw new AccessApiError(503, 'CONNECTION_UNAVAILABLE');
    return undefined;
  };
  fireEvent.click(lastButton('Cancel task'));
  await screen.findByText('Confirm the unfinished change');
  const original = calls.find((c) => c.method === 'POST')?.body;
  first.unmount();
  fault = null;
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'Review change' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
  await screen.findByText('Task cancelled.');
  expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual(original);
});
it.each(['mutation', 'readback'])('does not confirm a forged %s', async (mode) => {
  render(view(api()));
  await review();
  fault = (path, method) =>
    mode === 'mutation' && method === 'POST'
      ? { tenantId: 'foreign' }
      : mode === 'readback' && path.includes('/changes/')
        ? { ...receipts[0], reason: 'Forged reason' }
        : undefined;
  fireEvent.click(lastButton('Cancel task'));
  await screen.findByText('Confirm the unfinished change');
  expect(screen.queryByText('Task cancelled.')).not.toBeInTheDocument();
  expect(processingPending.size).toBe(1);
});
it('allows editing after a confirmed invalid request', async () => {
  render(view(api()));
  await review();
  fault = (_, method) => {
    if (method === 'POST') throw new AccessApiError(400, 'PROCESSING_CHANGE_INVALID');
    return undefined;
  };
  fireEvent.click(lastButton('Cancel task'));
  await waitFor(() => {
    expect(processingPending.size).toBe(0);
  });
  expect(screen.getByLabelText('Reason')).toBeEnabled();
});
it('requires fresh review when the job or customer permission changes', async () => {
  render(view(api()));
  await review();
  fault = (_, method) => {
    if (method === 'POST') throw new AccessApiError(409, 'PROCESSING_CUSTOMER_PERMISSION_REQUIRED');
    return undefined;
  };
  fireEvent.click(lastButton('Cancel task'));
  await screen.findByText(/This task changed while you were working/);
  expect(processingPending.size).toBe(0);
  expect(screen.queryByRole('button', { name: 'Check again' })).not.toBeInTheDocument();
});
it('hides old tenant data and discards late responses', async () => {
  let finish: (page: QueuePage) => void = () => undefined;
  const value = api();
  fault = (path) =>
    path === ''
      ? new Promise<QueuePage>((resolve) => {
          finish = resolve;
        })
      : undefined;
  const mounted = render(view(value));
  await act(async () => {
    await Promise.resolve();
  });
  const old = finish;
  fault = () => new Promise(() => undefined);
  mounted.rerender(view(value, 'T002', 'A901'));
  await act(async () => {
    old(queue());
    await Promise.resolve();
  });
  expect(screen.queryByText('Aisha Khan')).not.toBeInTheDocument();
});
it('does not expose another administrator pending change', async () => {
  processingPending.set('T001:A901', {
    job,
    customerName: 'Other customer',
    change: {
      operationId: '1'.repeat(32),
      expectedRevision: job.revision,
      action: 'cancel',
      reason: 'Other actor',
    },
  });
  render(view(api()));
  await screen.findByRole('button', { name: 'View task Document processing' });
  expect(screen.queryByText('Confirm the unfinished change')).not.toBeInTheDocument();
  expect(screen.queryByText('Other customer')).not.toBeInTheDocument();
});
it('rejects an invalid customer selection before querying', () => {
  window.history.replaceState(null, '', '/access/processing?customerId=bad%20id');
  render(view(api()));
  expect(screen.getByText(/Invalid customer selection/)).toBeVisible();
  expect(calls).toHaveLength(0);
});
it('loads the next bounded job page with an exact cursor', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    ...job,
    jobId: 'job-' + String(i).padStart(3, '0'),
  }));
  fault = (path) =>
    path === ''
      ? {
          ...queue(rows),
          matching: 51,
          counts: { ...queue(rows).counts, queued: 51 },
          nextCursor: rows[49]?.jobId,
        }
      : undefined;
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'Next tasks' }));
  await waitFor(() => {
    expect(calls.some((c) => c.path === '?after=job-049')).toBe(true);
  });
  fireEvent.click(await screen.findByRole('button', { name: 'First page' }));
  await waitFor(() => {
    expect(calls.filter((c) => c.path === '').length).toBe(2);
  });
});
it('opens earlier attempt history with a bounded attempt cursor', async () => {
  const attempts = Array.from({ length: 50 }, (_, i) => ({
    attempt: 100 - i,
    startedAt: '2026-10-01T09:00:00Z',
    endedAt: '2026-10-01T09:01:00Z',
    outcome: 'FAILED',
    failureCode: 'job.owner.unavailable',
    retryable: true,
  }));
  fault = (path) =>
    path === '/job-one/attempts'
      ? { tenantId: 'T001', jobId: 'job-one', items: attempts, nextBeforeAttempt: 51 }
      : path.includes('beforeAttempt=51')
        ? { tenantId: 'T001', jobId: 'job-one', items: [], nextBeforeAttempt: null }
        : undefined;
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'View task Document processing' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Earlier attempts' }));
  await waitFor(() => {
    expect(calls.some((c) => c.path === '/job-one/attempts?beforeAttempt=51')).toBe(true);
  });
  expect(await screen.findByRole('button', { name: 'Latest attempts' })).toBeVisible();
});

it('keeps the exact monitored document version in queue queries and rejects unrelated owner rows', async () => {
  window.history.replaceState(
    null,
    '',
    '/access/processing?customerId=customer-one&documentVersionId=version-one',
  );
  job = { ...job, documentVersionId: 'version-one' };
  render(view(api()));
  await screen.findByRole('button', { name: 'View task Document processing' });
  expect(
    calls.some((c) => c.path === '?customerId=customer-one&documentVersionId=version-one'),
  ).toBe(true);
  expect(screen.getByText('One document selected')).toBeVisible();
});
it('rejects a different document returned for the selected recovery view', async () => {
  window.history.replaceState(null, '', '/access/processing?documentVersionId=version-one');
  job = { ...job, documentVersionId: 'other-version' };
  render(view(api()));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'View task Document processing' }),
  ).not.toBeInTheDocument();
});
