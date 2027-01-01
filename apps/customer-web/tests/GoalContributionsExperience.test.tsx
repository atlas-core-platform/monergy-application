import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessApi, AccessApiError } from '../src/access/accessApi';
import GoalContributionsExperience from '../src/product/GoalContributionsExperience';
import type {
  ProductFinancialGoal,
  ProductGoalContribution,
  ProductGoalContributionDraft,
} from '../src/product/productApi';
const session = {
  tenantId: 'T001',
  actorId: 'A100',
  authenticationContextId: 'customer-session',
  subjectVersion: 2,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const goal: ProductFinancialGoal = {
  financialGoalId: 'goal-saved',
  operationId: 'c'.repeat(32),
  customerId: 'reference-customer',
  goal: { name: 'Education fund', targetAmount: 100000, currency: 'INR', targetDate: '2030-06-30' },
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
const contribution: ProductGoalContributionDraft = {
  financialGoalId: goal.financialGoalId,
  goalRevision: 1,
  amount: 1000,
  contributionDate: '2026-10-01',
};
const record: ProductGoalContribution = {
  goalContributionId: 'contribution-saved',
  operationId: 'a'.repeat(32),
  customerId: goal.customerId,
  contribution,
  sourceGoal: goal.goal,
  recordedBy: 'A100',
  recordedAt: '2026-10-20T00:00:00Z',
  declarationStatus: 'CUSTOMER_REPORTED',
  revision: 1,
};
const list = (items: ProductGoalContribution[] = []) => ({
  items,
  hasMore: false,
  dataDurability: 'Temporary data',
});
function element(api: AccessApi, canCreate = true, canRead = true, source = goal) {
  return (
    <FoundationProvider appearance="midnight">
      <GoalContributionsExperience
        api={api}
        goal={source}
        canCreate={canCreate}
        canRead={canRead}
      />
    </FoundationProvider>
  );
}
const mount = (api: AccessApi, canCreate = true, canRead = true) =>
  render(element(api, canCreate, canRead));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Record contribution' }));
  const drawer = screen.getByRole('dialog', { name: 'Record contribution' });
  expect(within(drawer).getByLabelText('Contribution amount')).toHaveValue(null);
  await user.type(within(drawer).getByLabelText('Contribution amount'), '1000');
  fireEvent.change(within(drawer).getByLabelText('Contribution date'), {
    target: { value: '2026-10-01' },
  });
  return drawer;
}
it('records explicit amounts and dates against an exact goal version without moving money', async () => {
  const api = new AccessApi(session);
  let saved = false;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const request = vi.spyOn(api, 'product').mockImplementation((path, method, input) => {
    if (method === 'GET') {
      expect(path).toBe('v1/goal-contributions?financialGoalId=goal-saved');
      return Promise.resolve(list(saved ? [record] : []));
    }
    expect(input).toEqual({ operationId: record.operationId, contribution });
    saved = true;
    return Promise.resolve(record);
  });
  mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  expect(request.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(0);
  expect(drawer).toHaveTextContent('Goal version 1');
  expect(drawer).toHaveTextContent('Currency: INR');
  await user.click(within(drawer).getByRole('button', { name: 'Save contribution' }));
  expect(await screen.findByText('Contribution saved')).toBeVisible();
  await user.click(await screen.findByRole('button', { name: 'View contribution: 2026-10-01' }));
  const details = screen.getByRole('dialog', { name: 'Contribution details' });
  expect(details).toHaveTextContent('Education fund');
  expect(details).toHaveTextContent('Payment, allocation and achievement have not been verified.');
});
it('retries the identical uncertain operation after close and reopen even when the goal changes currency', async () => {
  const api = new AccessApi(session);
  let attempts = 0;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((_p, method) =>
      method === 'GET'
        ? Promise.resolve(list())
        : ++attempts === 1
          ? Promise.reject(new AccessApiError(503, 'unavailable'))
          : Promise.resolve(record),
    );
  const view = mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  await user.click(within(drawer).getByRole('button', { name: 'Save contribution' }));
  await within(drawer).findByText(/The save has not been confirmed/);
  await user.click(within(drawer).getByRole('button', { name: 'Close' }));
  view.rerender(
    element(api, true, true, { ...goal, revision: 2, goal: { ...goal.goal, currency: 'USD' } }),
  );
  await user.click(screen.getByRole('button', { name: 'Continue contribution confirmation' }));
  expect(screen.getByRole('dialog', { name: 'Record contribution' })).toHaveTextContent(
    'Currency: INR',
  );
  await user.click(screen.getByRole('button', { name: 'Retry contribution confirmation' }));
  expect(await screen.findByText('Contribution saved')).toBeVisible();
  const writes = request.mock.calls.filter(([, method]) => method === 'POST');
  expect(writes).toHaveLength(2);
  expect(writes[0]?.[2]).toEqual(writes[1]?.[2]);
});
it('requires renewed review if the goal changes before the first save', async () => {
  const api = new AccessApi(session);
  const request = vi.spyOn(api, 'product').mockResolvedValue(list());
  const view = mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  view.rerender(
    element(api, true, true, { ...goal, revision: 2, goal: { ...goal.goal, currency: 'USD' } }),
  );
  expect(within(drawer).getByText(/The goal version changed/)).toBeVisible();
  expect(within(drawer).getByRole('button', { name: 'Save contribution' })).toBeDisabled();
  expect(request.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(0);
});
it.each([400, 409])('handles confirmed %s rejection without success', async (status) => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockImplementation((_p, method) =>
    method === 'GET'
      ? Promise.resolve(list())
      : Promise.reject(new AccessApiError(status, 'invalid')),
  );
  mount(api);
  const user = userEvent.setup();
  const drawer = await fill(user);
  await user.click(within(drawer).getByRole('button', { name: 'Save contribution' }));
  await within(drawer).findByText(
    status === 400 ? /Check the positive amount/ : /The contribution changed/,
  );
  if (status === 400) expect(within(drawer).getByLabelText('Contribution amount')).toBeEnabled();
  else expect(within(drawer).getByLabelText('Contribution amount')).toBeDisabled();
  expect(screen.queryByText('Contribution saved')).not.toBeInTheDocument();
});
it('edits only reported amount/date using the saved contribution and immutable target version', async () => {
  const api = new AccessApi(session);
  let current = record;
  const revised = { ...record, revision: 2, contribution: { ...contribution, amount: 1250 } };
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  vi.spyOn(api, 'product').mockImplementation((path, method, body) => {
    if (method === 'GET') return Promise.resolve(list([current]));
    expect(path).toBe('v1/goal-contributions/contribution-saved/corrections');
    expect(body).toEqual({
      operationId: record.operationId,
      expectedRevision: 1,
      contribution: revised.contribution,
    });
    current = revised;
    return Promise.resolve(revised);
  });
  const view = mount(api);
  view.rerender(
    element(api, true, true, { ...goal, revision: 2, goal: { ...goal.goal, currency: 'USD' } }),
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Edit contribution: 2026-10-01' }));
  const drawer = screen.getByRole('dialog', { name: 'Edit contribution' });
  expect(drawer).toHaveTextContent('Currency: INR');
  fireEvent.change(within(drawer).getByLabelText('Contribution amount'), {
    target: { value: '1250' },
  });
  await user.click(within(drawer).getByRole('button', { name: 'Save contribution changes' }));
  expect(await screen.findByText('Contribution saved')).toBeVisible();
});
it('permits read-only history and hides mutation controls', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record]));
  mount(api, false);
  await screen.findByRole('button', { name: 'View contribution: 2026-10-01' });
  expect(screen.queryByRole('button', { name: 'Record contribution' })).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Edit contribution: 2026-10-01' }),
  ).not.toBeInTheDocument();
});
it('makes no request without read access', () => {
  const api = new AccessApi(session);
  const request = vi.spyOn(api, 'product');
  mount(api, true, false);
  expect(screen.getByText(/Goal contributions are not included/)).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});
it('keeps unavailable contributions separate from an empty list', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockRejectedValue(new AccessApiError(503, 'unavailable'));
  mount(api);
  await screen.findByText('Goal contributions are unavailable. Try again.');
  expect(screen.queryByText(/No contributions reported/)).not.toBeInTheDocument();
});
it.each(['amount', 'source', 'goal', 'goal-version', 'date', 'status', 'revision'])(
  'keeps changed %s confirmation uncertain',
  async (field) => {
    const api = new AccessApi(session);
    const changed = structuredClone(record);
    if (field === 'amount') changed.contribution.amount = 2;
    if (field === 'source') changed.sourceGoal.currency = 'USD';
    if (field === 'goal') changed.contribution.financialGoalId = 'goal-other';
    if (field === 'goal-version') changed.contribution.goalRevision = 2;
    if (field === 'date') changed.contribution.contributionDate = '2026-09-01';
    if (field === 'status') changed.declarationStatus = 'VERIFIED';
    if (field === 'revision') changed.revision = 9;
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    vi.spyOn(api, 'product').mockImplementation((_p, method) =>
      method === 'GET' ? Promise.resolve(list()) : Promise.resolve(changed),
    );
    mount(api);
    const user = userEvent.setup();
    const drawer = await fill(user);
    await user.click(within(drawer).getByRole('button', { name: 'Save contribution' }));
    await within(drawer).findByText(/The save has not been confirmed/);
    expect(screen.queryByText('Contribution saved')).not.toBeInTheDocument();
  },
);
it.each(['zero', 'precision', 'future', 'missing-date'])(
  'requires explicit valid %s before saving',
  async (kind) => {
    const api = new AccessApi(session);
    vi.spyOn(api, 'product').mockResolvedValue(list());
    mount(api);
    const user = userEvent.setup();
    const drawer = await fill(user);
    if (kind === 'zero')
      fireEvent.change(within(drawer).getByLabelText('Contribution amount'), {
        target: { value: '0' },
      });
    if (kind === 'precision')
      fireEvent.change(within(drawer).getByLabelText('Contribution amount'), {
        target: { value: '1.001' },
      });
    if (kind === 'future' || kind === 'missing-date')
      fireEvent.change(within(drawer).getByLabelText('Contribution date'), {
        target: { value: kind === 'future' ? '2099-01-01' : '' },
      });
    expect(within(drawer).getByRole('button', { name: 'Save contribution' })).toBeDisabled();
  },
);
it('discards a late prior-goal list even when transport ignores cancellation', async () => {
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
  await screen.findByText(/No contributions reported/);
  await act(async () => {
    finish(list([record]));
    await Promise.resolve();
  });
  expect(
    screen.queryByRole('button', { name: 'View contribution: 2026-10-01' }),
  ).not.toBeInTheDocument();
});
it('hides sensitive records and editors after capability removal', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record]));
  const view = mount(api);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Edit contribution: 2026-10-01' }));
  view.rerender(element(api, false, false));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'View contribution: 2026-10-01' }),
  ).not.toBeInTheDocument();
});
it.each(['customer', 'goal', 'source', 'goal-version', 'gap', 'tail', 'cursor', 'status'])(
  'rejects substituted %s history',
  async (kind) => {
    const api = new AccessApi(session);
    const second = { ...record, revision: 2 };
    const first = structuredClone(second);
    const items = [first, structuredClone(record)];
    let cursor: number | null = null;
    if (kind === 'customer') first.customerId = 'foreign';
    if (kind === 'goal') first.contribution.financialGoalId = 'goal-other';
    if (kind === 'source') first.sourceGoal.currency = 'USD';
    if (kind === 'goal-version') first.contribution.goalRevision = 2;
    if (kind === 'gap') first.revision = 9;
    if (kind === 'tail') items.pop();
    if (kind === 'cursor') cursor = 1;
    if (kind === 'status') first.declarationStatus = 'VERIFIED';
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
      await screen.findByRole('button', { name: 'View contribution history: 2026-10-01' }),
    );
    expect(await screen.findByText('Contribution history is unavailable.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'View version 2' })).not.toBeInTheDocument();
  },
);
it('shows exact historical contribution versions', async () => {
  const api = new AccessApi(session);
  const second = { ...record, revision: 2, contribution: { ...contribution, amount: 1250 } };
  vi.spyOn(api, 'product').mockImplementation((path) =>
    Promise.resolve(
      path.endsWith('/history')
        ? { items: [second, record], hasMore: false, nextBeforeRevision: null }
        : list([second]),
    ),
  );
  mount(api, false);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'View contribution history: 2026-10-01' }),
  );
  await user.click(await screen.findByRole('button', { name: 'View version 1' }));
  expect(screen.getByRole('region', { name: 'Saved contribution version 1' })).toHaveTextContent(
    'Education fund',
  );
  expect(screen.getByRole('region', { name: 'Saved contribution version 1' })).toHaveTextContent(
    '100000 INR',
  );
});
it.each(['goal', 'customer', 'duplicate'])(
  'rejects %s rows in the selected-goal list',
  async (kind) => {
    const api = new AccessApi(session);
    const changed = structuredClone(record);
    if (kind === 'goal') changed.contribution.financialGoalId = 'goal-other';
    if (kind === 'customer') changed.customerId = 'foreign';
    vi.spyOn(api, 'product').mockResolvedValue(
      list(kind === 'duplicate' ? [record, record] : [changed]),
    );
    mount(api);
    await screen.findByText('Goal contributions are unavailable. Try again.');
    expect(
      screen.queryByRole('button', { name: 'View contribution: 2026-10-01' }),
    ).not.toBeInTheDocument();
  },
);

it('pages the source-bound history and retains the version-one tail', async () => {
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
    await screen.findByRole('button', { name: 'View contribution history: 2026-10-01' }),
  );
  await user.click(await screen.findByRole('button', { name: 'Earlier versions' }));
  expect(await screen.findByRole('button', { name: 'View version 1' })).toBeVisible();
  expect(request.mock.calls.some(([path]) => path.endsWith('/history?beforeRevision=2'))).toBe(
    true,
  );
});

const withdrawn: ProductGoalContribution = {
  ...record,
  operationId: 'b'.repeat(32),
  declarationStatus: 'CUSTOMER_WITHDRAWN',
  withdrawalReason: 'Reported twice',
  revision: 2,
};
async function withdrawForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole('button', { name: 'Withdraw contribution report: 2026-10-01' }),
  );
  const drawer = screen.getByRole('dialog', { name: 'Withdraw contribution report' });
  expect(within(drawer).getByRole('button', { name: 'Confirm withdrawal' })).toBeDisabled();
  await user.type(within(drawer).getByLabelText('Withdrawal reason'), 'Reported twice');
  return drawer;
}
it('withdraws only after an explicit reason and preserves amounts and history', async () => {
  const api = new AccessApi(session);
  let current = record;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  const request = vi.spyOn(api, 'product').mockImplementation((path, method, input) => {
    if (method === 'GET')
      return Promise.resolve(
        path.endsWith('/history')
          ? { items: [withdrawn, record], hasMore: false, nextBeforeRevision: null }
          : list([current]),
      );
    expect(path).toBe('v1/goal-contributions/contribution-saved/withdrawals');
    expect(input).toEqual({
      operationId: withdrawn.operationId,
      expectedRevision: 1,
      reason: 'Reported twice',
    });
    current = withdrawn;
    return Promise.resolve(withdrawn);
  });
  mount(api);
  const user = userEvent.setup();
  const drawer = await withdrawForm(user);
  expect(drawer).toHaveTextContent('This does not reverse a payment or move money.');
  expect(request.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(0);
  await user.click(within(drawer).getByRole('button', { name: 'Confirm withdrawal' }));
  await screen.findByText('Contribution report withdrawn');
  expect(
    screen.queryByRole('button', { name: 'Edit contribution: 2026-10-01' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Withdraw contribution report: 2026-10-01' }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'View contribution history: 2026-10-01' }));
  await user.click(await screen.findByRole('button', { name: 'View version 2' }));
  expect(screen.getByRole('region', { name: 'Saved contribution version 2' })).toHaveTextContent(
    'Reported twice',
  );
  await user.click(screen.getByRole('button', { name: 'View version 1' }));
  expect(screen.getByRole('region', { name: 'Saved contribution version 1' })).toHaveTextContent(
    'Customer reported',
  );
});
it('keeps an uncertain withdrawal identical through closing, reopening and changed goal currency', async () => {
  const api = new AccessApi(session);
  let count = 0;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((_path, method) =>
      method === 'GET'
        ? Promise.resolve(list([record]))
        : ++count === 1
          ? Promise.reject(new AccessApiError(503, 'unavailable'))
          : Promise.resolve(withdrawn),
    );
  const view = mount(api);
  const user = userEvent.setup();
  const drawer = await withdrawForm(user);
  await user.click(within(drawer).getByRole('button', { name: 'Confirm withdrawal' }));
  await within(drawer).findByText(/Withdrawal has not been confirmed/);
  expect(within(drawer).getByLabelText('Withdrawal reason')).toBeDisabled();
  await user.click(within(drawer).getByRole('button', { name: 'Close' }));
  view.rerender(
    element(api, true, true, { ...goal, revision: 2, goal: { ...goal.goal, currency: 'USD' } }),
  );
  await user.click(screen.getByRole('button', { name: 'Continue withdrawal confirmation' }));
  expect(screen.getByRole('dialog', { name: 'Withdraw contribution report' })).toHaveTextContent(
    'Education fund',
  );
  await user.click(screen.getByRole('button', { name: 'Retry withdrawal confirmation' }));
  await screen.findByText('Contribution report withdrawn');
  const writes = request.mock.calls.filter(([, method]) => method === 'POST');
  expect(writes).toHaveLength(2);
  expect(writes[0]?.[2]).toEqual(writes[1]?.[2]);
});
it.each([400, 409])('handles withdrawal rejection %s with renewed review', async (status) => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockImplementation((_path, method) =>
    method === 'GET'
      ? Promise.resolve(list([record]))
      : Promise.reject(new AccessApiError(status, 'rejected')),
  );
  mount(api);
  const user = userEvent.setup();
  const drawer = await withdrawForm(user);
  await user.click(within(drawer).getByRole('button', { name: 'Confirm withdrawal' }));
  await within(drawer).findByText(
    status === 409 ? /The report changed/ : /Review the withdrawal reason/,
  );
  expect(within(drawer).getByLabelText('Withdrawal reason'))[
    status === 409 ? 'toBeDisabled' : 'toBeEnabled'
  ]();
  expect(screen.queryByText('Contribution report withdrawn')).not.toBeInTheDocument();
});
it.each(['amount', 'source', 'status', 'reason', 'revision', 'goal', 'customer'])(
  'rejects forged withdrawal %s confirmation',
  async (kind) => {
    const api = new AccessApi(session);
    const changed = structuredClone(withdrawn);
    if (kind === 'amount') changed.contribution.amount = 7;
    if (kind === 'source') changed.sourceGoal.currency = 'USD';
    if (kind === 'status') changed.declarationStatus = 'CUSTOMER_REPORTED';
    if (kind === 'reason') changed.withdrawalReason = 'Substituted';
    if (kind === 'revision') changed.revision = 3;
    if (kind === 'goal') changed.contribution.financialGoalId = 'foreign';
    if (kind === 'customer') changed.customerId = 'foreign';
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
    vi.spyOn(api, 'product').mockImplementation((_path, method) =>
      Promise.resolve(method === 'GET' ? list([record]) : changed),
    );
    mount(api);
    const user = userEvent.setup();
    const drawer = await withdrawForm(user);
    await user.click(within(drawer).getByRole('button', { name: 'Confirm withdrawal' }));
    await within(drawer).findByText(/Withdrawal has not been confirmed/);
    expect(screen.queryByText('Contribution report withdrawn')).not.toBeInTheDocument();
  },
);
it('discards late withdrawal confirmation after customer scope changes', async () => {
  const api = new AccessApi(session);
  let finish: (value: unknown) => void = () => undefined;
  vi.spyOn(api, 'product').mockImplementation((_path, method) =>
    method === 'GET'
      ? Promise.resolve(list([record]))
      : new Promise((resolve) => {
          finish = resolve;
        }),
  );
  const view = mount(api);
  const user = userEvent.setup();
  const drawer = await withdrawForm(user);
  await user.click(within(drawer).getByRole('button', { name: 'Confirm withdrawal' }));
  view.rerender(element(api, true, true, { ...goal, customerId: 'different-customer' }));
  await act(async () => {
    finish(withdrawn);
    await Promise.resolve();
  });
  expect(screen.queryByText('Contribution report withdrawn')).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
it('hides withdrawal controls for read-only customers and when access is removed', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(list([record]));
  const view = mount(api, false);
  await screen.findByRole('button', { name: 'View contribution: 2026-10-01' });
  expect(
    screen.queryByRole('button', { name: 'Withdraw contribution report: 2026-10-01' }),
  ).not.toBeInTheDocument();
  view.rerender(element(api));
  const user = userEvent.setup();
  await withdrawForm(user);
  view.rerender(element(api, false, false));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
it.each(['amount', 'earlier-withdrawn'])(
  'rejects impossible withdrawal history %s',
  async (kind) => {
    const api = new AccessApi(session);
    const earlier = structuredClone(record);
    if (kind === 'amount') earlier.contribution.amount = 2;
    else {
      earlier.declarationStatus = 'CUSTOMER_WITHDRAWN';
      earlier.withdrawalReason = 'Invalid';
    }
    vi.spyOn(api, 'product').mockImplementation((path) =>
      Promise.resolve(
        path.endsWith('/history')
          ? { items: [withdrawn, earlier], hasMore: false, nextBeforeRevision: null }
          : list([withdrawn]),
      ),
    );
    mount(api, false);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'View contribution history: 2026-10-01' }),
    );
    await screen.findByText('Contribution history is unavailable.');
  },
);
