import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessApi, AccessApiError } from '../src/access/accessApi';
import FinancialGoalsExperience from '../src/product/FinancialGoalsExperience';
import type { ProductFinancialGoal, ProductFinancialGoalDraft } from '../src/product/productApi';
const session = {
  tenantId: 'T001',
  actorId: 'A100',
  authenticationContextId: 'customer-session',
  subjectVersion: 2,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const goal: ProductFinancialGoalDraft = {
  name: 'Education fund',
  targetAmount: 100000,
  currency: 'INR',
  targetDate: '2030-06-30',
};
const record: ProductFinancialGoal = {
  financialGoalId: 'goal-saved',
  operationId: 'a'.repeat(32),
  customerId: 'reference-customer',
  goal,
  recordedBy: 'A100',
  recordedAt: '2026-10-20T00:00:00Z',
  declarationStatus: 'CUSTOMER_DEFINED',
  revision: 1,
  lifecycleStatus: 'IN_PROGRESS',
  lifecycleAsOfDate: '2026-10-20',
  lifecycleBasis: 'CUSTOMER_REPORTED',
  priorityLevel: 'NOT_SET',
  priorityAsOfDate: null,
  priorityBasis: 'CUSTOMER_REPORTED',
};
const list = (items: ProductFinancialGoal[] = []) => ({
  items,
  hasMore: false,
  dataDurability: 'Temporary data',
});
function element(api: AccessApi, canCreate = true, canRead = true) {
  return (
    <FoundationProvider appearance="midnight">
      <FinancialGoalsExperience api={api} canCreate={canCreate} canRead={canRead} />
    </FoundationProvider>
  );
}
const mount = (api: AccessApi, canCreate = true, canRead = true) =>
  render(element(api, canCreate, canRead));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Add goal' }));
  const drawer = screen.getByRole('dialog', { name: 'Add goal' });
  expect(within(drawer).getByLabelText('Goal amount')).toHaveValue(null);
  expect(within(drawer).getByLabelText('Currency')).toHaveValue('');
  for (const [label, value] of [
    ['Goal name', 'Education fund'],
    ['Goal amount', '100000'],
    ['Currency', 'inr'],
  ] as const)
    await user.type(within(drawer).getByLabelText(label), value);
  fireEvent.change(within(drawer).getByLabelText('Target date'), {
    target: { value: goal.targetDate },
  });
  return drawer;
}
it('saves explicit targets without documents and displays exact owner confirmation', async () => {
  const api = new AccessApi(session);
  let saved = false;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const request = vi.spyOn(api, 'product').mockImplementation((path, method, input) => {
    expect(path).toBe('v1/financial-goals');
    if (method === 'GET') return Promise.resolve(list(saved ? [record] : []));
    expect(input).toEqual({ operationId: record.operationId, goal });
    saved = true;
    return Promise.resolve(record);
  });
  mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  expect(request.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(0);
  await user.click(within(drawer).getByRole('button', { name: 'Save goal' }));
  expect(await screen.findByText('Goal saved: Education fund')).toBeVisible();
  await user.click(await screen.findByRole('button', { name: 'View goal: Education fund' }));
  const details = screen.getByRole('dialog', { name: 'Goal details' });
  expect(details).toHaveTextContent(goal.targetDate);
  expect(details).toHaveTextContent('Customer defined');
  expect(details).toHaveTextContent(
    'Progress is available from saved customer-reported contributions. Future required contributions and independent achievement are not calculated.',
  );
});
it('opens the exact current goal requested by an authorized Search result', async () => {
  window.history.replaceState(null, '', '/finances?type=GOAL&goal=goal-saved');
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record]));
  mount(api, false);
  const details = await screen.findByRole('dialog', { name: 'Goal details' });
  expect(within(details).getByText('Education fund')).toBeVisible();
  expect(within(details).getByText('Customer defined')).toBeVisible();
  expect(details).toHaveTextContent('Record version1');
});
it('does not substitute another goal when a Search result is no longer current', async () => {
  window.history.replaceState(null, '', '/finances?type=GOAL&goal=goal-missing');
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record]));
  mount(api, false);
  expect(
    await screen.findByText('This financial goal is not available in your current records.'),
  ).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Goal details' })).not.toBeInTheDocument();
});
it('retries the identical uncertain submission after closing and reopening', async () => {
  const api = new AccessApi(session);
  let attempts = 0;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((_path, method) =>
      method === 'GET'
        ? Promise.resolve(list())
        : ++attempts === 1
          ? Promise.reject(new AccessApiError(503, 'unavailable'))
          : Promise.resolve(record),
    );
  mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  await user.click(within(drawer).getByRole('button', { name: 'Save goal' }));
  await within(drawer).findByText(/The save has not been confirmed/);
  expect(within(drawer).getByLabelText('Goal amount')).toBeDisabled();
  await user.click(within(drawer).getByRole('button', { name: 'Close' }));
  await user.click(screen.getByRole('button', { name: 'Continue save confirmation' }));
  await user.click(screen.getByRole('button', { name: 'Retry save confirmation' }));
  expect(await screen.findByText('Goal saved: Education fund')).toBeVisible();
  const writes = request.mock.calls.filter(([, method]) => method === 'POST');
  expect(writes).toHaveLength(2);
  expect(writes[0]?.[2]).toEqual(writes[1]?.[2]);
});
it.each([400, 409])('handles confirmed %s rejections without reporting success', async (status) => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockImplementation((_p, method) =>
    method === 'GET'
      ? Promise.resolve(list())
      : Promise.reject(
          new AccessApiError(
            status,
            status === 409 ? 'FINANCIAL_GOAL_REVISION_CONFLICT' : 'invalid',
          ),
        ),
  );
  mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  await user.click(within(drawer).getByRole('button', { name: 'Save goal' }));
  await within(drawer).findByText(status === 400 ? /Check the goal name/ : /The goal changed/);
  if (status === 400) expect(within(drawer).getByLabelText('Goal amount')).toBeEnabled();
  else expect(within(drawer).getByLabelText('Goal amount')).toBeDisabled();
  expect(screen.queryByText('Goal saved: Education fund')).not.toBeInTheDocument();
});
it('edits explicit saved targets using the expected version', async () => {
  const api = new AccessApi(session);
  let current = record;
  const revised = { ...record, revision: 2, goal: { ...goal, targetAmount: 125000 } };
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  vi.spyOn(api, 'product').mockImplementation((path, method, body) => {
    if (method === 'GET') return Promise.resolve(list([current]));
    expect(path).toBe('v1/financial-goals/goal-saved/corrections');
    expect(body).toEqual({
      operationId: record.operationId,
      expectedRevision: 1,
      goal: revised.goal,
    });
    current = revised;
    return Promise.resolve(revised);
  });
  mount(api);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Edit goal: Education fund' }));
  const drawer = screen.getByRole('dialog', { name: 'Edit goal' });
  fireEvent.change(within(drawer).getByLabelText('Goal amount'), { target: { value: '125000' } });
  await user.click(within(drawer).getByRole('button', { name: 'Save goal changes' }));
  expect(await screen.findByText('Goal saved: Education fund')).toBeVisible();
});
it('records a customer-reported lifecycle change without claiming independent achievement', async () => {
  const api = new AccessApi(session);
  let current = record;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  const request = vi.spyOn(api, 'product').mockImplementation((path, method, input) => {
    if (method === 'GET') return Promise.resolve(list([current]));
    expect(path).toBe('v1/financial-goals/goal-saved/lifecycle');
    expect(input).toMatchObject({
      operationId: 'b'.repeat(32),
      expectedRevision: 1,
      status: 'PAUSED',
    });
    const asOfDate = (input as { asOfDate: string }).asOfDate;
    current = {
      ...record,
      operationId: 'b'.repeat(32),
      revision: 2,
      lifecycleStatus: 'PAUSED',
      lifecycleAsOfDate: asOfDate,
    };
    return Promise.resolve(current);
  });
  mount(api);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Update status: Education fund' }));
  const drawer = screen.getByRole('dialog', { name: 'Update goal status' });
  expect(within(drawer).getByText(/does not independently confirm achievement/u)).toBeVisible();
  expect(within(drawer).getByLabelText('New status')).toHaveValue('PAUSED');
  await user.click(within(drawer).getByRole('button', { name: 'Save status' }));
  expect(await screen.findByText('Goal saved: Education fund')).toBeVisible();
  expect(await screen.findByText('Paused')).toBeVisible();
  expect(request.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(1);
});
it('retries an uncertain lifecycle report with the identical operation and disables duplicate edits', async () => {
  const api = new AccessApi(session);
  let attempts = 0;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  const paused = {
    ...record,
    operationId: 'b'.repeat(32),
    revision: 2,
    lifecycleStatus: 'PAUSED' as const,
    lifecycleAsOfDate: new Date().toISOString().slice(0, 10),
  };
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((_path, method) =>
      method === 'GET'
        ? Promise.resolve(list([record]))
        : ++attempts === 1
          ? Promise.reject(new AccessApiError(503, 'unavailable'))
          : Promise.resolve(paused),
    );
  mount(api);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Update status: Education fund' }));
  const drawer = screen.getByRole('dialog', { name: 'Update goal status' });
  await user.click(within(drawer).getByRole('button', { name: 'Save status' }));
  await within(drawer).findByText(/has not been confirmed/u);
  expect(within(drawer).getByLabelText('New status')).toBeDisabled();
  await user.click(within(drawer).getByRole('button', { name: 'Retry status confirmation' }));
  expect(await screen.findByText('Goal saved: Education fund')).toBeVisible();
  const writes = request.mock.calls.filter(([, method]) => method === 'POST');
  expect(writes).toHaveLength(2);
  expect(writes[0]?.[2]).toEqual(writes[1]?.[2]);
});
it('records customer-reported priority and retries an uncertain confirmation without claiming advice', async () => {
  const api = new AccessApi(session);
  let attempts = 0;
  let current = record;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('cccccccc-cccc-cccc-cccc-cccccccccccc');
  const request = vi.spyOn(api, 'product').mockImplementation((path, method, input) => {
    if (method === 'GET') return Promise.resolve(list([current]));
    expect(path).toBe('v1/financial-goals/goal-saved/priority');
    if (++attempts === 1) return Promise.reject(new AccessApiError(503, 'unavailable'));
    const asOfDate = (input as { asOfDate: string }).asOfDate;
    current = {
      ...record,
      operationId: 'c'.repeat(32),
      revision: 2,
      priorityLevel: 'MEDIUM',
      priorityAsOfDate: asOfDate,
    };
    return Promise.resolve(current);
  });
  mount(api);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Set priority: Education fund' }));
  const drawer = screen.getByRole('dialog', { name: 'Set goal priority' });
  expect(
    within(drawer).getByText(
      /not financial advice, a score, a required contribution, or proof of achievement/u,
    ),
  ).toBeVisible();
  expect(within(drawer).getByLabelText('Priority')).toHaveValue('MEDIUM');
  await user.click(within(drawer).getByRole('button', { name: 'Save priority' }));
  await within(drawer).findByText(/has not been confirmed/u);
  expect(within(drawer).getByLabelText('Priority')).toBeDisabled();
  await user.click(within(drawer).getByRole('button', { name: 'Retry priority confirmation' }));
  expect(await screen.findByText('Goal saved: Education fund')).toBeVisible();
  expect(await screen.findByText('Medium priority')).toBeVisible();
  const writes = request.mock.calls.filter(([, method]) => method === 'POST');
  expect(writes).toHaveLength(2);
  expect(writes[0]?.[2]).toEqual(writes[1]?.[2]);
});
it('keeps read-only records and hides editing', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record]));
  mount(api, false);
  await screen.findByRole('button', { name: 'View goal: Education fund' });
  expect(screen.queryByRole('button', { name: 'Add goal' })).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Edit goal: Education fund' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Set priority: Education fund' }),
  ).not.toBeInTheDocument();
});
it('makes no request without read access', () => {
  const api = new AccessApi(session);
  const request = vi.spyOn(api, 'product');
  mount(api, true, false);
  expect(screen.getByText(/Financial goals are not included/)).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});
it('keeps unavailable data separate from an empty goal list', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockRejectedValue(new AccessApiError(503, 'unavailable'));
  mount(api);
  await screen.findByText('Financial goals are unavailable. Try again.');
  expect(screen.queryByText(/No financial goals added/)).not.toBeInTheDocument();
});
it.each(['amount', 'currency', 'date', 'status', 'revision', 'operation'])(
  'keeps a changed %s confirmation uncertain',
  async (field) => {
    const api = new AccessApi(session);
    const changed = structuredClone(record);
    if (field === 'amount') changed.goal.targetAmount = 2;
    if (field === 'currency') changed.goal.currency = 'USD';
    if (field === 'date') changed.goal.targetDate = '2035-01-01';
    if (field === 'status') Object.assign(changed, { declarationStatus: 'ACHIEVED' });
    if (field === 'revision') changed.revision = 9;
    if (field === 'operation') changed.operationId = 'b'.repeat(32);
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    vi.spyOn(api, 'product').mockImplementation((_p, method) =>
      method === 'GET' ? Promise.resolve(list()) : Promise.resolve(changed),
    );
    mount(api);
    const user = userEvent.setup();
    const drawer = await fill(user);
    await user.click(within(drawer).getByRole('button', { name: 'Save goal' }));
    await within(drawer).findByText(/The save has not been confirmed/);
    expect(screen.queryByText('Goal saved: Education fund')).not.toBeInTheDocument();
  },
);
it.each(['zero', 'precision', 'currency', 'date'])(
  'requires valid explicit %s before saving',
  async (kind) => {
    const api = new AccessApi(session);
    vi.spyOn(api, 'product').mockResolvedValue(list());
    mount(api);
    const user = userEvent.setup();
    const drawer = await fill(user);
    if (kind === 'zero')
      fireEvent.change(within(drawer).getByLabelText('Goal amount'), { target: { value: '0' } });
    if (kind === 'precision')
      fireEvent.change(within(drawer).getByLabelText('Goal amount'), {
        target: { value: '1.001' },
      });
    if (kind === 'currency')
      fireEvent.change(within(drawer).getByLabelText('Currency'), { target: { value: 'I' } });
    if (kind === 'date')
      fireEvent.change(within(drawer).getByLabelText('Target date'), { target: { value: '' } });
    expect(within(drawer).getByRole('button', { name: 'Save goal' })).toBeDisabled();
  },
);
it('discards a late prior-session list when transport ignores cancellation', async () => {
  const api = new AccessApi(session);
  let finish: (value: unknown) => void = () => undefined;
  const request = vi.spyOn(api, 'product').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = mount(api);
  await waitFor(() => {
    expect(request).toHaveBeenCalled();
  });
  const next = new AccessApi({ ...session, actorId: 'A200' });
  vi.spyOn(next, 'product').mockResolvedValue(list());
  view.rerender(element(next));
  await screen.findByText(/No financial goals added/);
  await act(async () => {
    finish(list([record]));
    await Promise.resolve();
  });
  expect(screen.queryByText('Education fund')).not.toBeInTheDocument();
});
it('hides records and editors immediately after access is removed', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record]));
  const view = mount(api);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Edit goal: Education fund' }));
  view.rerender(element(api, false, false));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByText('Education fund')).not.toBeInTheDocument();
});
it('discards a late confirmation after the customer API changes', async () => {
  const api = new AccessApi(session);
  let finish: (value: unknown) => void = () => undefined;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  vi.spyOn(api, 'product').mockImplementation((_p, method) =>
    method === 'GET'
      ? Promise.resolve(list())
      : new Promise((resolve) => {
          finish = resolve;
        }),
  );
  const view = mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  await user.click(within(drawer).getByRole('button', { name: 'Save goal' }));
  const next = new AccessApi({ ...session, actorId: 'A200' });
  vi.spyOn(next, 'product').mockResolvedValue(list());
  view.rerender(element(next));
  await screen.findByText(/No financial goals added/);
  await act(async () => {
    finish(record);
    await Promise.resolve();
  });
  expect(screen.queryByText('Goal saved: Education fund')).not.toBeInTheDocument();
});
it('shows saved goal versions and pages bounded history', async () => {
  const api = new AccessApi(session);
  const records = Array.from({ length: 51 }, (_, i) => ({ ...record, revision: 51 - i }));
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((path) =>
      Promise.resolve(
        path.endsWith('/history?beforeRevision=2')
          ? { items: [record], hasMore: false, nextBeforeRevision: null }
          : path.endsWith('/history')
            ? { items: records.slice(0, 50), hasMore: true, nextBeforeRevision: 2 }
            : list([records.at(0) ?? record]),
      ),
    );
  mount(api, false);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'View goal history: Education fund' }),
  );
  await user.click(await screen.findByRole('button', { name: 'View version 51' }));
  expect(screen.getByRole('region', { name: 'Saved goal version 51' })).toHaveTextContent(
    goal.targetDate,
  );
  await user.click(screen.getByRole('button', { name: 'Earlier versions' }));
  await screen.findByRole('button', { name: 'View version 1' });
  expect(request.mock.calls.some(([path]) => path.endsWith('beforeRevision=2'))).toBe(true);
});
it.each(['customer', 'goal', 'gap', 'tail', 'cursor', 'status'])(
  'rejects substituted %s in history',
  async (kind) => {
    const api = new AccessApi(session);
    const second = { ...record, revision: 2 };
    const first = structuredClone(second);
    const items = [first, structuredClone(record)];
    let cursor: number | null = null;
    if (kind === 'customer') first.customerId = 'foreign';
    if (kind === 'goal') first.financialGoalId = 'foreign';
    if (kind === 'gap') first.revision = 9;
    if (kind === 'tail') items.pop();
    if (kind === 'cursor') cursor = 1;
    if (kind === 'status') Object.assign(first, { declarationStatus: 'ACHIEVED' });
    vi.spyOn(api, 'product').mockImplementation((path) =>
      Promise.resolve(
        path.endsWith('/history')
          ? { items, hasMore: false, nextBeforeRevision: cursor }
          : list([second]),
      ),
    );
    mount(api, false);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'View goal history: Education fund' }),
    );
    expect(await screen.findByText('Goal history is unavailable.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'View version 2' })).not.toBeInTheDocument();
  },
);
it('rejects duplicate goal rows', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record, record]));
  mount(api);
  await screen.findByText('Financial goals are unavailable. Try again.');
  expect(screen.queryByText('Education fund')).not.toBeInTheDocument();
});

it('opens contribution records for the selected goal before any document source exists', async () => {
  const api = new AccessApi(session);
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((path) =>
      Promise.resolve(path === 'v1/financial-goals' ? list([record]) : list()),
    );
  mount(api);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'View contributions: Education fund' }),
  );
  const drawer = screen.getByRole('dialog', { name: 'Goal contributions' });
  expect(await within(drawer).findByText(/No contributions reported/)).toBeVisible();
  expect(
    request.mock.calls.some(
      ([path]) => path === 'v1/goal-contributions?financialGoalId=goal-saved',
    ),
  ).toBe(true);
  await user.click(within(drawer).getByRole('button', { name: 'Record contribution' }));
  expect(await screen.findByLabelText('Contribution amount')).toHaveValue(null);
  expect(screen.getByText(/Goal: Education fund · Goal version 1 · Currency: INR/u)).toBeVisible();
});
