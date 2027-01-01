import { FoundationProvider } from '@monergy/ui-foundation';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { AccessApi } from '../src/access/accessApi';
import { Context } from '../src/access/workspaceSession';
import type { WorkspaceSessionState } from '../src/access/workspaceSession';
import CustomerAssistanceCases from '../src/cases/CustomerAssistanceCases';
import DsaCaseWorkspace from '../src/cases/DsaCaseWorkspace';

const session = {
  tenantId: 'T001',
  actorId: 'A100',
  authenticationContextId: 'session-one',
  subjectVersion: 3,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const submitted = {
  caseId: 'case-0123456789abcdef01234567',
  requestType: 'Financial assistance',
  state: 'Submitted',
  version: 1,
  createdAt: '2026-10-31T10:00:00Z',
  acceptedAt: null,
  assignedToMe: false,
  dataDurability: 'Temporary data',
  customerId: null,
  assignedActorId: null,
} as const;
const accepted = {
  ...submitted,
  state: 'Accepted',
  version: 2,
  acceptedAt: '2026-10-31T10:01:00Z',
  assignedToMe: true,
  customerId: 'C001',
  assignedActorId: 'D300',
} as const;
const durableAccepted = { ...accepted, dataDurability: 'Durable test data' } as const;

function state(api: AccessApi, area: 'product' | 'dsa'): WorkspaceSessionState {
  return {
    status: 'authorized',
    session,
    api,
    authorization:
      area === 'product'
        ? {
            area: 'product',
            context: {
              tenantId: 'T001',
              actorId: 'A100',
              customerId: 'C001',
              customerName: 'Customer',
              capabilities: [],
              environment: 'LOCAL',
              dataDurability: 'Temporary data',
              productionAccepted: false,
            },
          }
        : { area: 'dsa', authority: 'DsaCaseManager', policyVersion: 2, subjectVersion: 3 },
    message: '',
    recovery: null,
    connect: vi.fn().mockResolvedValue(undefined),
    retry: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
    cancel: vi.fn(),
  };
}
function mount(component: ReactNode, value: WorkspaceSessionState) {
  return render(
    <FoundationProvider appearance="midnight">
      <Context value={value}>{component}</Context>
    </FoundationProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('submits one actor-bound customer case and prevents a duplicate active request', async () => {
  vi.stubGlobal('crypto', { randomUUID: () => 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' });
  const api = new AccessApi(session);
  const writes: unknown[] = [];
  vi.spyOn(api, 'case').mockImplementation((_path, method = 'GET', body) => {
    if (method === 'POST') {
      writes.push(body);
      return Promise.resolve(submitted);
    }
    return Promise.resolve({ tenantId: 'T001', actorId: 'A100', items: [] });
  });
  mount(<CustomerAssistanceCases />, state(api, 'product'));
  fireEvent.click(await screen.findByRole('button', { name: 'Request assistance' }));
  expect(await screen.findByText(/submitted to the DSA/)).toBeVisible();
  expect(writes).toEqual([{ operationId: 'a'.repeat(32) }]);
  expect(screen.getByRole('button', { name: 'Request assistance' })).toBeDisabled();
  expect(screen.getByText('Submitted')).toBeVisible();
  expect(screen.queryByText(/A100|C001|net worth/i)).not.toBeInTheDocument();
});

it('shows the append-only lifecycle history returned for the current customer case', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue({
    tenantId: 'T001',
    caseId: accepted.caseId,
    customerId: 'C001',
    dsaActorId: 'D300',
    status: 'NotGranted',
    consentVersion: 1,
    grantId: null,
    expiresAt: null,
  });
  vi.spyOn(api, 'case').mockImplementation((path) =>
    Promise.resolve(
      path.endsWith('/history')
        ? {
            caseId: submitted.caseId,
            dataDurability: 'Temporary data',
            events: [
              {
                eventId: 'a'.repeat(32),
                action: 'Submitted',
                version: 1,
                occurredAt: submitted.createdAt,
              },
              {
                eventId: 'b'.repeat(32),
                action: 'Accepted',
                version: 2,
                occurredAt: accepted.acceptedAt,
              },
            ],
          }
        : { tenantId: 'T001', actorId: 'A100', items: [{ ...accepted, assignedToMe: false }] },
    ),
  );
  mount(<CustomerAssistanceCases />, state(api, 'product'));
  fireEvent.click(await screen.findByRole('button', { name: 'View history' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Case history');
  expect(dialog).toHaveTextContent('Submitted');
  expect(dialog).toHaveTextContent('Accepted');
});

it('records and revokes only the assigned-case DSA document permission', async () => {
  vi.stubGlobal('crypto', { randomUUID: () => 'dddddddd-dddd-dddd-dddd-dddddddddddd' });
  const api = new AccessApi(session);
  let granted = false;
  const writes: { method: string; body: unknown }[] = [];
  vi.spyOn(api, 'case').mockResolvedValue({
    tenantId: 'T001',
    actorId: 'A100',
    items: [{ ...accepted, assignedToMe: false }],
  });
  vi.spyOn(api, 'product').mockImplementation((_path, method = 'GET', body) => {
    if (method !== 'GET') {
      writes.push({ method, body });
      granted = method === 'POST';
    }
    return Promise.resolve({
      tenantId: 'T001',
      caseId: accepted.caseId,
      customerId: 'C001',
      dsaActorId: 'D300',
      status: granted ? 'Granted' : 'NotGranted',
      consentVersion: granted ? 2 : 1,
      grantId: granted ? 'grant-one' : null,
      expiresAt: granted ? new Date(Date.now() + 86_400_000).toISOString() : null,
    });
  });
  mount(<CustomerAssistanceCases />, state(api, 'product'));
  fireEvent.click(await screen.findByRole('button', { name: 'Allow DSA upload' }));
  expect(await screen.findByText(/permission was recorded/i)).toBeVisible();
  expect(writes[0]?.method).toBe('POST');
  expect(writes[0]?.body).toMatchObject({ operationId: 'd'.repeat(32), expectedVersion: 1 });
  expect(screen.getByText(/does not allow the DSA to read your documents/i)).toBeVisible();
});

it('lets an eligible DSA accept exactly the visible version without exposing customer data', async () => {
  vi.stubGlobal('crypto', { randomUUID: () => 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' });
  const dsaSession = { ...session, actorId: 'D300' };
  const api = new AccessApi(dsaSession);
  let write: unknown;
  vi.spyOn(api, 'case').mockImplementation((_path, method = 'GET', body) => {
    if (method === 'POST') {
      write = body;
      return Promise.resolve(durableAccepted);
    }
    return Promise.resolve({
      tenantId: 'T001',
      actorId: 'D300',
      items: _path === 'work' ? [submitted] : [],
    });
  });
  mount(<DsaCaseWorkspace />, { ...state(api, 'dsa'), session: dsaSession });
  fireEvent.click(await screen.findByRole('button', { name: 'Accept case' }));
  expect(await screen.findByText(/now assigned to you/)).toBeVisible();
  expect(write).toEqual({ operationId: 'b'.repeat(32), expectedVersion: 1 });
  expect(screen.getByText('Assigned to you')).toBeVisible();
  expect(screen.queryByText(/Durable test data/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Accept case' })).not.toBeInTheDocument();
  expect(screen.queryByText(/A100|C001|net worth/i)).not.toBeInTheDocument();
});

it('records a tenant-bound DSA prospect without claiming identity activation or Consent', async () => {
  vi.stubGlobal('crypto', { randomUUID: () => 'cccccccc-cccc-cccc-cccc-cccccccccccc' });
  const dsaSession = { ...session, actorId: 'D300' };
  const api = new AccessApi(dsaSession);
  const writes: unknown[] = [];
  vi.spyOn(api, 'case').mockImplementation((path, method = 'GET', body) => {
    if (method === 'POST') {
      writes.push(body);
      return Promise.resolve({
        prospectId: 'prospect-0123456789abcdef01234567',
        displayName: 'New Customer',
        contactEmail: 'new.customer@example.test',
        state: 'Draft',
        version: 1,
        createdAt: '2026-12-04T08:00:00Z',
        updatedAt: '2026-12-04T08:00:00Z',
        originatedByMe: true,
        dataDurability: 'Durable test data',
      });
    }
    return Promise.resolve({ tenantId: 'T001', actorId: 'D300', items: path === 'work' ? [] : [] });
  });
  mount(<DsaCaseWorkspace />, { ...state(api, 'dsa'), session: dsaSession });
  fireEvent.change(await screen.findByLabelText('Customer name'), {
    target: { value: 'New Customer' },
  });
  fireEvent.change(screen.getByLabelText('Contact email'), {
    target: { value: 'new.customer@example.test' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Record prospect' }));
  expect(await screen.findByText(/Prospect recorded/)).toBeVisible();
  expect(screen.getByText('new.customer@example.test')).toBeVisible();
  expect(writes).toEqual([
    {
      operationId: 'c'.repeat(32),
      displayName: 'New Customer',
      contactEmail: 'new.customer@example.test',
      contactPurposeAcknowledged: true,
    },
  ]);
  expect(
    screen.getByText(
      /does not create credentials, prove email ownership, accept agreements, grant Consent/i,
    ),
  ).toBeVisible();
});

it('fails closed on tenant-mismatched queue data', async () => {
  const dsaSession = { ...session, actorId: 'D300' };
  const api = new AccessApi(dsaSession);
  vi.spyOn(api, 'case').mockResolvedValue({
    tenantId: 'T002',
    actorId: 'D300',
    items: [submitted],
  });
  mount(<DsaCaseWorkspace />, { ...state(api, 'dsa'), session: dsaSession });
  await waitFor(() => {
    expect(screen.getByText(/assistance queue could not be verified/i)).toBeVisible();
  });
  expect(screen.queryByText(submitted.caseId)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Accept case' })).not.toBeInTheDocument();
});
