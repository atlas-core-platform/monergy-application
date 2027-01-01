import { FoundationProvider } from '@monergy/ui-foundation';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AccessExperience from '../src/access/AccessExperience';
import { AccessApi, establishSession, recordId } from '../src/access/accessApi';

const session = {
  tenantId: 'T001',
  actorId: 'A900',
  authenticationContextId: 'test-session',
  subjectVersion: 1,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const member = {
  actorId: 'A100',
  normalizedEmail: 'person@example.test',
  status: 'Active',
  tenantAdmin: false,
  businessRoleId: null,
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const mount = (path = '/access/users') => {
  const owner = globalThis.fetch;
  vi.stubGlobal('fetch', (url: RequestInfo | URL, options?: RequestInit) => {
    const value = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (value.endsWith('/entry-api/local/v1/context'))
      return Promise.resolve(
        json({ kind: 'tenant', tenantId: 'T001', displayName: 'Reference organization' }),
      );
    if (value.includes('context') && !value.endsWith('/administration/context'))
      return Promise.resolve(json({ error: 'DENIED' }, 403));
    return owner(url, options);
  });
  return render(
    <FoundationProvider>
      <AccessExperience path={path} />
    </FoundationProvider>,
  );
};
async function connect() {
  const user = userEvent.setup();
  fireEvent.change(await screen.findByLabelText('Local access key'), {
    target: { value: 'test-key-not-a-real-credential' },
  });
  await user.click(screen.getByRole('button', { name: 'Connect workspace' }));
  return user;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('tenant administration trust boundaries', () => {
  it('removes copied terminal whitespace from a local key before authentication', async () => {
    const request = vi.fn((url: string, options?: RequestInit) => {
      expect(url).toBe('/identity-api/local/v1/tenant-sessions');
      expect(options?.method).toBe('POST');
      return Promise.resolve(json(session));
    });
    vi.stubGlobal('fetch', request);

    await establishSession('T001', '  test-key-not-a-real-credential\r\n');

    const headers = new Headers(request.mock.calls[0]?.[1]?.headers);
    expect(headers.get('X-Monergy-Reference-Authentication')).toBe(
      'test-key-not-a-real-credential',
    );
  });

  it('keeps administration unavailable when the server rejects administrator authority', async () => {
    let ownerCalls = 0;
    const ownerFetch = vi.fn<(url: string, options?: RequestInit) => Promise<Response>>(() => {
      ownerCalls += 1;
      return Promise.resolve(
        ownerCalls === 1 ? json(session) : json({ error: 'ADMIN_REQUIRED' }, 403),
      );
    });
    vi.stubGlobal('fetch', (url: string, options?: RequestInit) =>
      url.endsWith('/persona-credentials')
        ? Promise.resolve(json({ enabled: false }))
        : ownerFetch(url, options),
    );
    mount();
    await connect();
    expect(
      await screen.findByText('This identity has no workspace available for this organization.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Import people' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Local access key')).toHaveValue('');
  });

  it('hands a credential page to the person without navigating the administrator session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.endsWith('/tenant-sessions')) return Promise.resolve(json(session));
        if (url.endsWith('/administration/context'))
          return Promise.resolve(
            json({ tenantId: 'T001', actorId: 'A900', authority: 'TenantAdmin', policyVersion: 7 }),
          );
        if (url.endsWith('/persona-credentials')) return Promise.resolve(json({ enabled: false }));
        if (url.endsWith('/capabilities')) return Promise.resolve(json({ capabilities: [] }));
        if (url.includes('/administration/persona-invitations'))
          return Promise.resolve(
            json({
              items: [{ actorId: 'A100', state: 'Completed' }],
              nextCursor: null,
              deliveryEnabled: false,
            }),
          );
        return Promise.resolve(
          json({
            policyVersion: 7,
            items: url.includes('/members') ? [member] : [],
            nextCursor: null,
          }),
        );
      }),
    );
    mount();
    const user = await connect();
    await user.click(await screen.findByRole('button', { name: 'Recovery instructions' }));
    const dialog = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText('Password recovery')).toBeVisible());
    expect(dialog.getByText(/They must open it in their own browser/)).toBeVisible();
    expect(
      dialog.getByRole<HTMLInputElement>('textbox', { name: "Person's credential page address" })
        .value,
    ).toContain('/access?email=person%40example.test');
    expect(screen.getByRole('button', { name: 'Recovery instructions' })).toBeVisible();
  });

  it(
    'preserves an unsaved edit after a policy conflict and clears tenant data when authority expires',
    { timeout: 60000 },
    async () => {
      let expired = false;
      const writes: unknown[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, options?: RequestInit) => {
          if (url.endsWith('/administration/context'))
            return Promise.resolve(
              json({
                tenantId: session.tenantId,
                actorId: session.actorId,
                authority: 'TenantAdmin',
                policyVersion: 7,
              }),
            );
          if (url.includes('/identity-api/')) return Promise.resolve(json(session));
          if (url.endsWith('/capabilities')) return Promise.resolve(json({ capabilities: [] }));
          if (expired) return Promise.resolve(json({ error: 'SESSION_NOT_CURRENT' }, 401));
          if (options?.method === 'PUT') {
            writes.push(JSON.parse(typeof options.body === 'string' ? options.body : '{}'));
            return Promise.resolve(json({ error: 'POLICY_VERSION_CONFLICT' }, 409));
          }
          return Promise.resolve(
            json({
              policyVersion: 7,
              items: url.includes('/members') ? [member] : [],
              nextCursor: null,
            }),
          );
        }),
      );
      mount();
      const user = await connect();
      await user.click(await screen.findByRole('button', { name: 'Open person@example.test' }));
      // rc-component test IDs can collide with the status Select; real browser tests assert dialog names.
      const editor = within(await screen.findByRole('dialog'));
      expect(editor.getByText('person@example.test', { exact: true })).toBeVisible();
      await user.click(await editor.findByRole('switch', { name: 'Organization Administrator' }));
      await user.click(editor.getByRole('button', { name: 'Review change' }));
      // rc-component uses a fixed title ID in NODE_ENV=test; the browser test
      // separately verifies the dialog's accessible name with real unique IDs.
      const title = await screen.findByText('Review changes');
      const dialog = title.closest<HTMLElement>('[role="dialog"]');
      if (!dialog) throw new Error('Review title must belong to a dialog.');
      const review = within(dialog);
      const authority = within(review.getByRole('region', { name: 'Review changes' }))
        .getByText('Organization Administrator')
        .closest('.access-review-row');
      expect(authority).toHaveTextContent('ChangedCurrentNoProposedYes');
      expect(writes).toEqual([]);
      await user.click(review.getByRole('button', { name: 'Save changes' }));
      expect(
        await screen.findByText(/workspace changed or this operation conflicts/),
      ).toBeVisible();
      expect(screen.getByRole('switch', { name: 'Organization Administrator' })).toBeChecked();
      expect(writes).toEqual([
        { expectedPolicyVersion: 7, businessRoleId: null, active: true, tenantAdmin: true },
      ]);
      expect(screen.getByRole('button', { name: 'Review change' })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'Reload current records' }));
      expect(await screen.findByText(/Current information refreshed/)).toBeVisible();
      expect(writes).toHaveLength(1);
      expired = true;
      await user.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByRole('button', { name: 'Connect workspace' })).toBeVisible();
      expect(screen.queryByText('person@example.test')).not.toBeInTheDocument();
    },
  );

  it(
    'never stages an invalid CSV and preserves the staged revision when processing',
    { timeout: 30000 },
    async () => {
      let valid = false;
      const calls: { url: string; body: unknown }[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, options?: RequestInit) => {
          const body: unknown = options?.body
            ? JSON.parse(typeof options.body === 'string' ? options.body : '{}')
            : null;
          calls.push({ url, body });
          if (url.endsWith('/administration/context'))
            return Promise.resolve(
              json({
                tenantId: session.tenantId,
                actorId: session.actorId,
                authority: 'TenantAdmin',
                policyVersion: 7,
              }),
            );
          if (url.includes('/identity-api/')) return Promise.resolve(json(session));
          if (url.endsWith('/preview'))
            return Promise.resolve(
              json({
                valid,
                policyVersion: 7,
                contentHash: 'hash',
                rowCount: 1,
                errors: valid ? [] : [{ rowNumber: 2, field: 'email', code: 'INVALID_EMAIL' }],
              }),
            );
          if (url.endsWith('/commit'))
            return Promise.resolve(
              json({
                id: 'import-one',
                status: 'Pending',
                policyVersion: 8,
                rowCount: 1,
                identities: [],
              }),
            );
          if (url.endsWith('/process'))
            return Promise.resolve(
              json({
                id: 'import-one',
                status: 'Activated',
                policyVersion: 9,
                rowCount: 1,
                identities: [
                  { rowNumber: 2, normalizedEmail: member.normalizedEmail, actorId: 'ci-person' },
                ],
              }),
            );
          return Promise.resolve(json({ policyVersion: 7, items: [member], nextCursor: null }));
        }),
      );
      mount();
      const user = await connect();
      await user.click(await screen.findByRole('button', { name: 'Import people' }));
      const drawer = within(await screen.findByRole('dialog'));
      expect(drawer.getByText('Import people', { exact: true })).toBeVisible();
      await user.click(drawer.getByText('Paste CSV instead'));
      fireEvent.change(await drawer.findByRole('textbox', { name: 'CSV contents' }), {
        target: { value: 'email,role_code,group_codes\ninvalid,,' },
      });
      await user.click(drawer.getByRole('button', { name: 'Validate entire file' }));
      expect(await screen.findByText('1 issues to resolve')).toBeVisible();
      expect(calls.some((call) => call.url.endsWith('/commit'))).toBe(false);
      valid = true;

      fireEvent.change(drawer.getByRole('textbox', { name: 'CSV contents' }), {
        target: { value: 'email,role_code,group_codes\nperson@example.test,,' },
      });
      await user.click(drawer.getByRole('button', { name: 'Validate entire file' }));
      await user.click(await drawer.findByRole('button', { name: 'Confirm onboarding' }));
      await user.click(await screen.findByRole('button', { name: 'Onboard people' }));
      expect(await screen.findByText('Person access activated.')).toBeVisible();
      const staged = calls.find((call) => call.url.endsWith('/commit'));
      const processed = calls.find((call) => call.url.endsWith('/process'));
      expect(processed?.url.replace('/process', '')).toBe(staged?.url.replace('/commit', ''));
      expect(processed?.body).toEqual({ expectedPolicyVersion: 8 });
      expect(staged?.body).toEqual({
        expectedPolicyVersion: 7,
        csv: 'email,role_code,group_codes\nperson@example.test,,',
        contentHash: 'hash',
      });
    },
  );

  it(
    'selects resource access by owner-resolved business name while sending the immutable ID',
    { timeout: 60000 },
    async () => {
      const writes: unknown[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, options?: RequestInit) => {
          if (url.includes('/identity-api/local/v1/tenant-sessions'))
            return Promise.resolve(json(session));
          if (url.endsWith('/administration/context'))
            return Promise.resolve(
              json({
                tenantId: session.tenantId,
                actorId: session.actorId,
                authority: 'TenantAdmin',
                policyVersion: 7,
              }),
            );
          if (url.endsWith('/capabilities'))
            return Promise.resolve(
              json({
                capabilities: [
                  {
                    capabilityId: 'financial-profile.profile.read',
                    service: 'financial-profile',
                    displayName: 'Read financial profile',
                    resourceType: 'customer',
                    lifecycle: 'Active',
                  },
                ],
              }),
            );
          if (url.includes('/administration/members'))
            return Promise.resolve(json({ policyVersion: 7, items: [member], nextCursor: null }));
          if (url.includes('/administration/resource-grants') && options?.method === 'POST') {
            writes.push(JSON.parse(typeof options.body === 'string' ? options.body : '{}'));
            return Promise.resolve(json({ id: 'grant-1', policyVersion: 8, subjectVersion: 2 }));
          }
          if (url.includes('/administration/resource-grants'))
            return Promise.resolve(json({ policyVersion: 7, items: [], nextCursor: null }));
          if (url.endsWith('/uat-api/v1/resource-directory/customer'))
            return Promise.resolve(
              json({
                resourceType: 'customer',
                items: [
                  {
                    resourceId: 'customer-a',
                    displayName: 'Reference Customer A',
                    secondaryLabel: 'Primary client',
                  },
                ],
              }),
            );
          return Promise.resolve(json({ policyVersion: 7, items: [], nextCursor: null }));
        }),
      );

      mount('/access/resources');
      const user = await connect();
      await user.click(await screen.findByRole('button', { name: 'Create individual access' }));
      const editor = within(await screen.findByRole('dialog'));
      await user.click(editor.getByRole('combobox', { name: 'Person' }));
      await user.click(await screen.findByTitle('person@example.test'));
      await user.click(editor.getByRole('combobox', { name: 'Allowed action' }));
      await user.click(await screen.findByTitle('Read financial profile'));
      await user.click(editor.getByRole('combobox', { name: 'Business record' }));
      await user.click(await screen.findByTitle('Reference Customer A · Primary client'));

      expect(editor.getByRole('combobox', { name: 'Business record' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      expect(editor.queryByText('customer-a')).not.toBeInTheDocument();

      await user.click(editor.getByRole('button', { name: 'Review change' }));
      const reviewTitle = await screen.findByText('Review new individual access');
      const reviewDialog = reviewTitle.closest<HTMLElement>('[role="dialog"]');
      if (!reviewDialog) throw new Error('Review title must belong to a dialog.');
      const review = within(reviewDialog);
      expect(review.getByText('Reference Customer A')).toBeVisible();
      expect(review.queryByText('customer-a')).not.toBeInTheDocument();

      await user.click(review.getByRole('button', { name: 'Create individual access' }));
      expect(writes).toEqual([
        {
          expectedPolicyVersion: 7,
          actorId: 'A100',
          capabilityId: 'financial-profile.profile.read',
          resourceType: 'customer',
          resourceId: 'customer-a',
        },
      ]);
    },
  );

  it('rejects mixed-revision pagination and addresses resource grants by grant ID', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ policyVersion: 1, items: [], nextCursor: 'next' }))
      .mockResolvedValueOnce(json({ policyVersion: 2, items: [], nextCursor: null }));
    vi.stubGlobal('fetch', fetcher);
    await expect(new AccessApi(session).all('roles')).rejects.toMatchObject({ status: 409 });
    expect(recordId({ id: 'grant-1', actorId: 'A100' })).toBe('grant-1');
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
  });

  it('keeps the authenticated workspace when a directory type is unsupported', async () => {
    const onFailure = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ error: 'RESOURCE_DIRECTORY_UNAVAILABLE' }, 422)),
    );
    const api = new AccessApi(session, {
      signal: new AbortController().signal,
      onFailure,
      onOperation: vi.fn(),
    });
    await expect(api.resourceDirectory('document')).rejects.toMatchObject({
      status: 422,
      code: 'RESOURCE_DIRECTORY_UNAVAILABLE',
    });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('keeps the authenticated workspace when one feature owner is unavailable', async () => {
    const onFailure = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ error: 'AUDIT_OWNER_UNAVAILABLE' }, 503)),
    );
    const api = new AccessApi(session, {
      signal: new AbortController().signal,
      onFailure,
      onOperation: vi.fn(),
    });
    await expect(api.owner('audit', 'local/v1/administration/audit-log')).rejects.toMatchObject({
      status: 503,
      code: 'AUDIT_OWNER_UNAVAILABLE',
    });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it.each([401, 403])(
    'ends the administration view when current authority returns %s',
    async (status) => {
      const onFailure = vi.fn();
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ error: 'AUTHORITY_ENDED' }, status)));
      const api = new AccessApi(session, {
        signal: new AbortController().signal,
        onFailure,
        onOperation: vi.fn(),
      });
      await expect(api.owner('audit', 'local/v1/administration/audit-log')).rejects.toMatchObject({
        status,
      });
      expect(onFailure).toHaveBeenCalledOnce();
    },
  );
});
