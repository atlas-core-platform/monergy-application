import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessApi, AccessApiError } from '../src/access/accessApi';
import { CustomerManagement } from '../src/access/CustomerManagement';
import { pendingCustomerChanges } from '../src/access/customerManagementApi';
import type {
  AdminCustomer,
  AdminCustomerPage,
  StatusChange,
  StatusReceipt,
} from '../src/access/customerManagementApi';
const session = {
  tenantId: 'T001',
  actorId: 'A900',
  authenticationContextId: 'session-one',
  subjectVersion: 1,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const alice: AdminCustomer = {
  tenantId: 'T001',
  customerId: 'customer-one',
  displayName: 'Aisha Khan',
  email: 'aisha@example.test',
  secondaryLabel: 'Household',
  active: true,
  version: 1,
  ownerLinked: true,
  activationAvailable: true,
};
const list = (items = [alice]): AdminCustomerPage => ({
  tenantId: 'T001',
  items,
  nextCursor: null,
  total: items.length,
  active: items.filter((x) => x.active).length,
  inactive: items.filter((x) => !x.active).length,
  matching: items.length,
});
let row: AdminCustomer;
let receipts: StatusReceipt[];
let calls: { path: string; method: string; body: unknown }[];
let fault: ((path: string, method: string, body: unknown) => unknown) | null;
function api() {
  const result = new AccessApi(session);
  vi.spyOn(result, 'customerAdministration').mockImplementation(
    async (path = '', method = 'GET', body?: unknown) => {
      await Promise.resolve();
      calls.push({ path, method, body });
      const injected = fault?.(path, method, body);
      if (injected !== undefined) return injected;
      if (method === 'POST') {
        const change = body as StatusChange;
        const prior = receipts.find((r) => r.operationId === change.operationId);
        if (prior) return prior;
        const receipt = {
          tenantId: 'T001',
          customerId: row.customerId,
          operationId: change.operationId,
          before: row,
          after: { ...row, active: change.active, version: row.version + 1 },
          reason: change.reason,
          recordedBy: 'A900',
          recordedByLabel: 'admin@example.test',
          recordedAt: new Date().toISOString(),
        };
        row = receipt.after;
        receipts.unshift(receipt);
        return receipt;
      }
      if (path.includes('/history'))
        return {
          tenantId: 'T001',
          customerId: row.customerId,
          items: receipts,
          nextBeforeVersion: null,
        };
      if (path.includes('/changes/'))
        return receipts.find((r) => r.operationId === path.split('/').at(-1));
      if (path.startsWith('/')) return row;
      return list([row]);
    },
  );
  return result;
}
const view = (value: AccessApi, tenantId = 'T001', actorId = 'A900') => (
  <FoundationProvider>
    <CustomerManagement api={value} tenantId={tenantId} actorId={actorId} />
  </FoundationProvider>
);
async function visibleButton(name: string, container: HTMLElement = document.body) {
  // Find the exact visible text before checking its button semantics. A global
  // role query computes every table-row button's accessible name in jsdom.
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
async function openDetails() {
  fireEvent.click(await visibleButton('View Aisha Khan'));
  const drawer = await findDialogByTitle('Customer details');
  return await visibleButton('Suspend customer', drawer);
}
async function review() {
  fireEvent.click(await openDetails());
  const dialog = await findDialogByTitle('Suspend customer');
  fireEvent.change(within(dialog).getByLabelText('Reason for the change'), {
    target: { value: 'Requested by customer' },
  });
  fireEvent.click(within(dialog).getByRole('checkbox'));
  return dialog;
}
beforeEach(() => {
  row = { ...alice };
  receipts = [];
  calls = [];
  fault = null;
  pendingCustomerChanges.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  pendingCustomerChanges.clear();
});
it('links an existing Customer-role People identity through the governed owner endpoint', async () => {
  const client = api();
  const actorId = 'ci-11111111111111111111111111111111';
  vi.spyOn(client, 'request').mockImplementation((path) =>
    Promise.resolve(
      path.includes('roles')
        ? { policyVersion: 1, items: [{ id: 'role-customer', code: 'customer' }], nextCursor: null }
        : {
            policyVersion: 1,
            items: [
              {
                actorId,
                normalizedEmail: 'customer@example.test',
                status: 'Active',
                businessRoleId: 'role-customer',
                tenantAdmin: false,
              },
              {
                actorId: 'ci-22222222222222222222222222222222',
                normalizedEmail: 'dsa@example.test',
                status: 'Active',
                businessRoleId: 'role-dsa',
                tenantAdmin: false,
              },
            ],
            nextCursor: null,
          },
    ),
  );
  fault = (path, method, body) =>
    path === '/owner-links' && method === 'POST'
      ? {
          tenantId: 'T001',
          customerId: 'customer-new',
          actorId,
          email: 'customer@example.test',
          displayName: (body as { displayName: string }).displayName,
          operationId: (body as { operationId: string }).operationId,
          recordedBy: 'A900',
          policyVersion: 1,
        }
      : undefined;
  render(view(client));
  fireEvent.click(await visibleButton('Complete Customer onboarding'));
  const modal = await findDialogByTitle('Complete existing Customer onboarding');
  await waitFor(() =>
    expect(
      within(modal).getByRole('combobox', { name: 'Existing Customer user' }),
    ).not.toBeDisabled(),
  );
  fireEvent.mouseDown(within(modal).getByRole('combobox', { name: 'Existing Customer user' }));
  fireEvent.click(await screen.findByText('customer@example.test (' + actorId + ')'));
  fireEvent.change(within(modal).getByLabelText('Customer display name'), {
    target: { value: 'New Customer' },
  });
  fireEvent.click(within(modal).getByRole('checkbox'));
  fireEvent.click(await visibleButton('Create Customer record', modal));
  expect(await screen.findByText(/Customer ownership recorded/)).toBeVisible();
  expect(calls.find((c) => c.path === '/owner-links' && c.method === 'POST')?.body).toMatchObject({
    actorId,
    displayName: 'New Customer',
  });
});
it('shows customer names, current counts and metadata without financial or protected identity fields', async () => {
  render(view(api()));
  await openDetails();
  expect(screen.getByText(/1 total customers · 1 active · 0 inactive/)).toBeVisible();
  expect(await screen.findByText('Owner link recorded')).toBeVisible();
  expect(screen.getByText('No administrator status changes have been recorded.')).toBeVisible();
  expect(screen.queryByText(/PAN|Date of birth|Net worth/)).not.toBeInTheDocument();
});
it('requires a reason and explicit review before mutation', async () => {
  render(view(api()));
  fireEvent.click(await openDetails());
  const confirm = screen.getByRole('button', { name: 'Confirm suspension' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reason for the change'), {
    target: { value: 'Reviewed' },
  });
  expect(confirm).toBeDisabled();
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});
it('suspends with the exact version and confirms the fresh receipt', async () => {
  render(view(api()));
  await review();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));
  expect(await screen.findByText('Customer suspension confirmed.')).toBeVisible();
  expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
    expectedVersion: 1,
    active: false,
    reason: 'Requested by customer',
  });
  expect(calls.some((c) => c.path.includes('/changes/'))).toBe(true);
  expect(await screen.findByText('Requested by customer')).toBeVisible();
  expect(screen.getByText(/Changed by admin@example.test/)).toBeVisible();
  expect(row.version).toBe(2);
});
it('reactivates a suspended customer and retains the named suspension history', async () => {
  const suspended = { ...alice, active: false, version: 2 };
  receipts = [
    {
      tenantId: 'T001',
      customerId: suspended.customerId,
      operationId: '1'.repeat(32),
      before: alice,
      after: suspended,
      reason: 'Requested by customer',
      recordedBy: 'A900',
      recordedByLabel: 'admin@example.test',
      recordedAt: new Date().toISOString(),
    },
  ];
  row = suspended;
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'View Aisha Khan' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reactivate customer' }));
  fireEvent.change(screen.getByLabelText('Reason for the change'), {
    target: { value: 'Customer requested access' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm reactivation' }));
  expect(await screen.findByText('Customer reactivation confirmed.')).toBeVisible();
  expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
    expectedVersion: 2,
    active: true,
    reason: 'Customer requested access',
  });
  expect(calls.some((c) => c.path.includes('/changes/'))).toBe(true);
  expect(await screen.findByText('Customer requested access')).toBeVisible();
  expect(screen.getByText('Requested by customer')).toBeVisible();
  expect(screen.getAllByText(/Changed by admin@example.test/)).toHaveLength(2);
  expect(row.version).toBe(3);
});
it('sends literal search to the owner', async () => {
  render(view(api()));
  await screen.findByRole('button', { name: 'View Aisha Khan' });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find customer' }), {
    target: { value: '  Aisha %  ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() => {
    expect(calls.some((c) => c.path === '?search=Aisha+%25')).toBe(true);
  });
});
it('filters inactive customers using the owner query', async () => {
  render(view(api()));
  await screen.findByRole('button', { name: 'View Aisha Khan' });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Customer status filter' }));
  fireEvent.click(
    await screen.findByText('Inactive', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() => {
    expect(calls.some((c) => c.path === '?status=inactive')).toBe(true);
  });
});
it('shows empty results without manufacturing a customer', async () => {
  fault = (path) => (path === '' ? list([]) : undefined);
  render(view(api()));
  expect(await screen.findByText('No customers match this search')).toBeVisible();
  expect(screen.queryByRole('button', { name: /View Aisha/ })).not.toBeInTheDocument();
});
it('keeps unavailability distinct from an empty directory', async () => {
  fault = () => {
    throw new AccessApiError(503, 'CUSTOMER_MANAGEMENT_UNAVAILABLE');
  };
  render(view(api()));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('0 total customers')).not.toBeInTheDocument();
});
it.each(['tenant', 'duplicate', 'count'])('rejects invalid directory data: %s', async (mode) => {
  fault = (path) =>
    path === ''
      ? mode === 'tenant'
        ? { ...list(), tenantId: 'foreign' }
        : mode === 'duplicate'
          ? list([row, row])
          : { ...list(), active: 500 }
      : undefined;
  render(view(api()));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'View Aisha Khan' })).not.toBeInTheDocument();
});
it('rejects foreign customer detail and hides lifecycle controls', async () => {
  fault = (path) => (path === '/customer-one' ? { ...row, customerId: 'other' } : undefined);
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'View Aisha Khan' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Suspend customer' })).not.toBeInTheDocument();
});
it('preserves identical input through uncertain close and retry', async () => {
  render(view(api()));
  const dialog = await review();
  let failed = false;
  fault = (_, method) => {
    if (method === 'POST' && !failed) {
      failed = true;
      throw new AccessApiError(503, 'CONNECTION_UNAVAILABLE');
    }
    return undefined;
  };
  fireEvent.click(await visibleButton('Confirm suspension', dialog));
  const pendingTitle = await screen.findByText('Confirm the pending customer change');
  const original = calls.find((c) => c.method === 'POST')?.body;
  fireEvent.click(await visibleButton('Close review', dialog));
  const warning = pendingTitle.closest<HTMLElement>('[role="alert"]');
  if (!warning) throw new Error('Expected pending customer change alert.');
  fireEvent.click(await visibleButton('Review pending change', warning));
  const reopened = await findDialogByTitle('Suspend customer');
  fireEvent.click(await visibleButton('Retry confirmation', reopened));
  await screen.findByText('Customer suspension confirmed.');
  expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([original, original]);
  expect(receipts).toHaveLength(1);
});
it('recovers the same operation after the same administrator reconnects', async () => {
  const mounted = render(view(api()));
  await review();
  fault = (_, method) => {
    if (method === 'POST') throw new AccessApiError(503, 'CONNECTION_UNAVAILABLE');
    return undefined;
  };
  fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));
  await screen.findByText('Confirm the pending customer change');
  const original = calls.find((c) => c.method === 'POST')?.body;
  mounted.unmount();
  fault = null;
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'Review pending change' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry confirmation' }));
  await screen.findByText('Customer suspension confirmed.');
  expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual(original);
});
it.each(['mutation', 'readback'])(
  'rejects forged %s and keeps the pending operation',
  async (mode) => {
    render(view(api()));
    await review();
    fault = (path, method) =>
      mode === 'mutation' && method === 'POST'
        ? { tenantId: 'foreign' }
        : mode === 'readback' && path.includes('/changes/')
          ? { ...receipts[0], reason: 'Forged reason' }
          : undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));
    await screen.findByText('Confirm the pending customer change');
    expect(screen.queryByText('Customer suspension confirmed.')).not.toBeInTheDocument();
    expect(pendingCustomerChanges.size).toBe(1);
  },
);
it('permits editing after a confirmed invalid request', async () => {
  render(view(api()));
  await review();
  fault = (_, method) => {
    if (method === 'POST') throw new AccessApiError(400, 'CUSTOMER_CHANGE_INVALID');
    return undefined;
  };
  fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));
  await waitFor(() => {
    expect(pendingCustomerChanges.size).toBe(0);
  });
  expect(screen.getByLabelText('Reason for the change')).toBeEnabled();
});
it('requires fresh customer review after a version conflict', async () => {
  render(view(api()));
  await review();
  fault = (_, method) => {
    if (method === 'POST') throw new AccessApiError(409, 'CUSTOMER_VERSION_CONFLICT');
    return undefined;
  };
  fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));
  await screen.findByText(/Customer status changed or the request conflicts/);
  expect(pendingCustomerChanges.size).toBe(0);
  expect(screen.queryByRole('button', { name: 'Retry confirmation' })).not.toBeInTheDocument();
});
it('hides old tenant data and discards a late prior response', async () => {
  let finish: (x: AdminCustomerPage) => void = () => undefined;
  const value = api();
  fault = (path) =>
    path === ''
      ? new Promise<AdminCustomerPage>((resolve) => {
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
    old(list());
    await Promise.resolve();
  });
  expect(screen.queryByText('Aisha Khan')).not.toBeInTheDocument();
});
it('does not expose another administrator pending operation', async () => {
  pendingCustomerChanges.set('T001:A901', {
    customer: alice,
    change: {
      operationId: '1'.repeat(32),
      expectedVersion: 1,
      active: false,
      reason: 'Other actor',
    },
  });
  render(view(api()));
  await visibleButton('View Aisha Khan');
  expect(screen.queryByText('Confirm the pending customer change')).not.toBeInTheDocument();
});
it('does not offer reactivation for an unavailable identity owner', async () => {
  row = { ...row, active: false, activationAvailable: false };
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'View Aisha Khan' }));
  expect(await screen.findByText('This customer cannot be reactivated here.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Reactivate customer' })).not.toBeInTheDocument();
});
it('loads the next customer page and can return to the first page', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    ...alice,
    customerId: 'customer-' + String(i).padStart(3, '0'),
    displayName: 'Customer ' + String(i),
  }));
  fault = (path) =>
    path === ''
      ? { ...list(rows), total: 51, active: 51, matching: 51, nextCursor: rows[49]?.customerId }
      : undefined;
  render(view(api()));
  fireEvent.click(await visibleButton('Next customers'));
  await waitFor(() => {
    expect(calls.some((c) => c.path === '?after=customer-049')).toBe(true);
  });
  fireEvent.click(await visibleButton('First page'));
  await waitFor(() => {
    expect(calls.filter((c) => c.path === '').length).toBe(2);
  });
});
it('opens earlier status history using the last exact version cursor', async () => {
  receipts = Array.from({ length: 50 }, (_, i) => {
    const version = 102 - i;
    return {
      tenantId: 'T001',
      customerId: row.customerId,
      operationId: version.toString(16).padStart(32, '0'),
      before: { ...row, version: version - 1, active: version % 2 === 0 },
      after: { ...row, version, active: version % 2 !== 0 },
      reason: 'Historical change ' + String(version),
      recordedBy: 'A900',
      recordedByLabel: 'admin@example.test',
      recordedAt: new Date().toISOString(),
    };
  });
  fault = (path) =>
    path === '/customer-one/history'
      ? { tenantId: 'T001', customerId: row.customerId, items: receipts, nextBeforeVersion: 53 }
      : path.includes('beforeVersion=53')
        ? { tenantId: 'T001', customerId: row.customerId, items: [], nextBeforeVersion: null }
        : undefined;
  render(view(api()));
  await openDetails();
  fireEvent.click(await screen.findByRole('button', { name: 'Earlier status changes' }));
  await waitFor(() => {
    expect(calls.some((c) => c.path === '/customer-one/history?beforeVersion=53')).toBe(true);
  });
  expect(await screen.findByRole('button', { name: 'Latest status changes' })).toBeVisible();
});
it('rejects foreign history without presenting lifecycle actions', async () => {
  fault = (path) =>
    path.includes('/history')
      ? { tenantId: 'foreign', customerId: row.customerId, items: [], nextBeforeVersion: null }
      : undefined;
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'View Aisha Khan' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Suspend customer' })).not.toBeInTheDocument();
});
