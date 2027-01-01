import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import PlatformAdministratorPortal from '../src/platform-administration/PlatformAdministratorPortal';
import { prepareAdministratorWelcomeUrl } from '../src/platform-administration/administratorWelcome';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const session = {
  actorId: 'A950',
  authority: 'PlatformAdministrator',
  session: 'platform-session',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const context = {
  actorId: 'A950',
  authority: 'PlatformAdministrator',
  environment: 'Local UAT',
  tenantAccess: false,
  customerDataAccess: false,
  breakGlassAvailable: false,
  productionAccepted: false,
};
const topology = {
  operationsRevision: 0,
  postures: [],
  services: [{ id: 'reporting', label: 'Reporting', implementation: 'Reports', available: true }],
};
const integrations = {
  revision: 0,
  providers: [
    {
      code: 'email',
      displayName: 'Email delivery',
      category: 'Communication',
      enabled: false,
      scope: 'Platform',
      options: {},
      secretConfigured: false,
      subscriptionStatus: 'Not configured',
      readiness: 'Not configured',
      updatedAt: '1970-01-01T00:00:00Z',
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Platform Administrator portal', () => {
  it('requires protected LOCAL tester authorization for platform password recovery', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(json({ error: 'PLATFORM_TESTER_AUTHORIZATION_REQUIRED' }, 403)),
    );
    vi.stubGlobal('fetch', fetch);
    render(<PlatformAdministratorPortal />);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Platform administrator email' }), {
      target: { value: 'a950.platform@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Protected LOCAL tester authorization'), {
      target: { value: 'invalid-tester-authorization' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request protected recovery' }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledTimes(1);
    });
    const [path, options] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/platform-api/local/v1/credentials/tester/recovery-link');
    expect(new Headers(options.headers).get('X-Monergy-Platform-Tester')).toBe(
      'invalid-tester-authorization',
    );
    expect(options.body).not.toContain('invalid-tester-authorization');
    expect(window.location.href).not.toContain('invalid-tester-authorization');
  });
  it('opens the protected Platform recovery form without putting the ticket in browser history', async () => {
    const ticket = 'a'.repeat(64);
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          json({
            welcomePath: '/platform#mode=recovery&ticket=' + ticket,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          }),
        ),
      ),
    );
    render(<PlatformAdministratorPortal />);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Platform administrator email' }), {
      target: { value: 'a950.platform@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Protected LOCAL tester authorization'), {
      target: { value: 'valid-local-authorization' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request protected recovery' }));
    expect(await screen.findByRole('button', { name: 'Reset password' })).toBeVisible();
    expect(window.location.href).not.toContain(ticket);
  });
  it('binds the first-administrator welcome page to the tenant host and invited recipient', () => {
    const welcome = prepareAdministratorWelcomeUrl(
      {
        welcomeUrl:
          'http://northwind.localhost:4338/welcome#tenant=tenant-02a&ticket=' +
          'a'.repeat(64) +
          '&return=%2Faccess',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        email: 'admin@northwind.example.test',
      },
      {
        organizationCode: 'tenant-02a',
        displayName: 'Northwind',
        hostname: 'northwind.localhost',
        initialAdministrator: 'admin@northwind.example.test',
      },
      { protocol: 'http:', port: '4338' },
    );

    const invitation = new URLSearchParams(welcome.hash.slice(1));
    expect(welcome.origin).toBe('http://northwind.localhost:4338');
    expect(invitation.get('tenant')).toBe('tenant-02a');
    expect(invitation.get('organization')).toBe('Northwind');
    expect(invitation.get('email')).toBe('admin@northwind.example.test');
    expect(welcome.href).not.toContain('tester');
    expect(welcome.href).not.toContain('session');

    expect(() =>
      prepareAdministratorWelcomeUrl(
        {
          welcomeUrl:
            'http://other.localhost:4338/welcome#tenant=tenant-02a&ticket=' +
            'a'.repeat(64) +
            '&return=%2Faccess',
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          email: 'admin@northwind.example.test',
        },
        {
          organizationCode: 'tenant-02a',
          displayName: 'Northwind',
          hostname: 'northwind.localhost',
          initialAdministrator: 'admin@northwind.example.test',
        },
        { protocol: 'http:', port: '4338' },
      ),
    ).toThrow('The administrator setup page was not valid.');

    expect(() =>
      prepareAdministratorWelcomeUrl(
        {
          welcomeUrl:
            'http://northwind.localhost:4338/welcome#tenant=tenant-02a&ticket=' +
            'a'.repeat(64) +
            '&return=%2Faccess',
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          email: 'someone-else@northwind.example.test',
        },
        {
          organizationCode: 'tenant-02a',
          displayName: 'Northwind',
          hostname: 'northwind.localhost',
          initialAdministrator: 'admin@northwind.example.test',
        },
        { protocol: 'http:', port: '4338' },
      ),
    ).toThrow('The administrator setup page was not valid.');
  });

  it('creates an organization through the platform session without collecting an administrator password', async () => {
    let created = false;
    const writes: Record<string, unknown>[] = [];
    const organization = {
      organizationCode: 'tenant-02a',
      organizationName: 'Northwind Advisory',
      organizationId: 'org-northwind',
      displayName: 'Northwind',
      tenantSlug: 'northwind',
      hostname: 'northwind.localhost',
      tenantUrl: 'http://northwind.localhost:4338',
      endpointStatus: 'Registered',
      country: 'IN',
      timeZone: 'Asia/Calcutta',
      initialAdministrator: 'admin@northwind.example.test',
      status: 'ReadyForAdmin',
      created: '2026-11-18T10:00:00Z',
      updated: '2026-11-18T10:01:00Z',
      readiness: 'Ready for first administrator',
      completedSteps: [1, 7, 2, 3, 4, 5, 6],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, options?: RequestInit) => {
        if (url.endsWith('/sessions')) return Promise.resolve(json(session));
        if (url.endsWith('/context')) return Promise.resolve(json(context));
        if (url.endsWith('/topology')) return Promise.resolve(json(topology));
        if (url.endsWith('/readiness')) return Promise.resolve(json({ gates: [] }));
        if (url.endsWith('/audit')) return Promise.resolve(json({ items: [] }));
        if (url.endsWith('/integrations')) return Promise.resolve(json(integrations));
        if (url.endsWith('/organizations') && options?.method === 'POST') {
          if (typeof options.body !== 'string') throw new Error('Expected organization JSON.');
          writes.push(JSON.parse(options.body) as Record<string, unknown>);
          created = true;
          return Promise.resolve(
            json({
              organizationCode: organization.organizationCode,
              status: organization.status,
              completedSteps: organization.completedSteps,
            }),
          );
        }
        if (url.endsWith('/organizations'))
          return Promise.resolve(json({ items: created ? [organization] : [] }));
        throw new Error('Unexpected request: ' + url);
      }),
    );
    render(<PlatformAdministratorPortal />);
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Platform!Password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(await screen.findByText('Organizations', { selector: 'span' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Organization name'), {
      target: { value: 'Northwind Advisory' },
    });
    fireEvent.change(dialog.getByLabelText('Display name'), { target: { value: 'Northwind' } });
    fireEvent.change(dialog.getByLabelText('Organization URL name (optional)'), {
      target: { value: 'northwind' },
    });
    fireEvent.change(dialog.getByLabelText('Initial Organization Administrator email'), {
      target: { value: 'admin@northwind.example.test' },
    });
    expect(dialog.queryByLabelText(/password/i)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Create organization' }));
    expect(await screen.findByText(/Organization code: tenant-02a/)).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      organizationName: 'Northwind Advisory',
      displayName: 'Northwind',
      initialAdministratorEmail: 'admin@northwind.example.test',
      tenantSlug: 'northwind',
      placement: 'Shared',
    });
    expect(screen.getByRole('link', { name: 'northwind.localhost' })).toHaveAttribute(
      'href',
      'http://northwind.localhost:4338',
    );
    expect(JSON.stringify(writes[0])).not.toMatch(/password|tester|secret/i);
  });

  it('uses a separate platform session and exposes no tenant or customer authority', async () => {
    const calls: { url: string; options?: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, options?: RequestInit) => {
        calls.push({ url, options });
        if (url.endsWith('/sessions/current') && options?.method === 'DELETE')
          return Promise.resolve(json({ revoked: true }));
        if (url.endsWith('/sessions')) return Promise.resolve(json(session));
        if (url.endsWith('/context')) return Promise.resolve(json(context));
        if (url.endsWith('/topology')) return Promise.resolve(json(topology));
        if (url.endsWith('/readiness')) return Promise.resolve(json({ gates: [] }));
        if (url.endsWith('/audit')) return Promise.resolve(json({ items: [] }));
        if (url.endsWith('/integrations')) return Promise.resolve(json(integrations));
        if (url.endsWith('/organizations')) return Promise.resolve(json({ items: [] }));
        throw new Error('Unexpected request: ' + url);
      }),
    );
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.EachTarget });
    render(<PlatformAdministratorPortal />);
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Platform!Password123' },
    });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'System status' })).toBeVisible();
    expect(screen.getByText(/cannot open organization or customer information/)).toBeVisible();
    expect(screen.queryByText('Organization Settings')).not.toBeInTheDocument();
    expect(screen.queryByText('Customer Assignments')).not.toBeInTheDocument();
    const contextCall = calls.find((call) => call.url.endsWith('/context'));
    const headers = new Headers(contextCall?.options?.headers);
    expect(headers.get('X-Monergy-Platform-Session')).toBe('platform-session');
    expect(headers.has('X-Monergy-Tenant')).toBe(false);
    expect(headers.has('X-Monergy-Session')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Open Monergy Administration', { exact: true })).toBeVisible();
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Platform!Password123' },
    });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'System status' })).toBeVisible();
    expect(calls.filter((call) => call.url.endsWith('/sessions'))).toHaveLength(2);
  });

  it('fails closed when the server reports tenant or break-glass authority', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.endsWith('/sessions')) return Promise.resolve(json(session));
        if (url.endsWith('/context'))
          return Promise.resolve(json({ ...context, tenantAccess: true }));
        if (url.endsWith('/topology')) return Promise.resolve(json(topology));
        if (url.endsWith('/readiness')) return Promise.resolve(json({ gates: [] }));
        if (url.endsWith('/audit')) return Promise.resolve(json({ items: [] }));
        if (url.endsWith('/integrations')) return Promise.resolve(json(integrations));
        if (url.endsWith('/organizations')) return Promise.resolve(json({ items: [] }));
        throw new Error('Unexpected request: ' + url);
      }),
    );
    const user = userEvent.setup();
    render(<PlatformAdministratorPortal />);
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Platform!Password123' },
    });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByText('Your administrator access could not be confirmed. Sign in again.'),
    ).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'System status' })).not.toBeInTheDocument();
  });

  it('records only a bounded versioned operational posture', async () => {
    let changed = false;
    const writes: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, options?: RequestInit) => {
        if (url.endsWith('/sessions')) return Promise.resolve(json(session));
        if (url.endsWith('/context')) return Promise.resolve(json(context));
        if (url.endsWith('/topology'))
          return Promise.resolve(
            json(
              changed
                ? {
                    ...topology,
                    operationsRevision: 1,
                    postures: [
                      {
                        serviceId: 'reporting',
                        posture: 'Normal',
                        note: 'Checking dependency.',
                        changedBy: 'A950',
                        changedAt: '2026-11-16T12:00:00Z',
                        version: 1,
                      },
                    ],
                  }
                : topology,
            ),
          );
        if (url.endsWith('/readiness')) return Promise.resolve(json({ gates: [] }));
        if (url.endsWith('/audit'))
          return Promise.resolve(
            json({
              items: changed
                ? [
                    {
                      operationId: 'a'.repeat(32),
                      serviceId: 'reporting',
                      posture: 'Normal',
                      note: 'Checking dependency.',
                      actorId: 'A950',
                      recordedAt: '2026-11-16T12:00:00Z',
                      version: 1,
                    },
                  ]
                : [],
            }),
          );
        if (url.endsWith('/integrations')) return Promise.resolve(json(integrations));
        if (url.endsWith('/organizations')) return Promise.resolve(json({ items: [] }));
        if (url.includes('/posture')) {
          if (typeof options?.body !== 'string') throw new Error('Expected a JSON request body.');
          writes.push(JSON.parse(options.body));
          changed = true;
          return Promise.resolve(json({ version: 1 }));
        }
        throw new Error('Unexpected request: ' + url);
      }),
    );
    const user = userEvent.setup();
    render(<PlatformAdministratorPortal />);
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Platform!Password123' },
    });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('button', { name: 'Add note' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Operational note'), 'Checking dependency.');
    await user.click(dialog.getByRole('button', { name: 'Save note' }));

    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    expect(writes[0]).toMatchObject({
      expectedVersion: 0,
      posture: 'Normal',
      note: 'Checking dependency.',
    });
    expect(writes[0]).not.toHaveProperty('tenantId');
    expect(writes[0]).not.toHaveProperty('permission');
    expect((await screen.findAllByText('Checking dependency.')).length).toBeGreaterThanOrEqual(1);
  });

  it('submits a provider secret once and never receives or repopulates it', async () => {
    const writes: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, options?: RequestInit) => {
        if (url.endsWith('/sessions')) return Promise.resolve(json(session));
        if (url.endsWith('/context')) return Promise.resolve(json(context));
        if (url.endsWith('/topology')) return Promise.resolve(json(topology));
        if (url.endsWith('/readiness')) return Promise.resolve(json({ gates: [] }));
        if (url.endsWith('/audit')) return Promise.resolve(json({ items: [] }));
        if (url.endsWith('/integrations')) return Promise.resolve(json(integrations));
        if (url.endsWith('/organizations')) return Promise.resolve(json({ items: [] }));
        if (url.endsWith('/integrations/email')) {
          if (typeof options?.body !== 'string') throw new Error('Expected provider JSON.');
          writes.push(JSON.parse(options.body) as Record<string, unknown>);
          return Promise.resolve(json({ ...integrations, revision: 1 }));
        }
        throw new Error('Unexpected request: ' + url);
      }),
    );
    render(<PlatformAdministratorPortal />);
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Platform!Password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const providerRow = (await screen.findByText('Email delivery')).closest('tr');
    if (!(providerRow instanceof HTMLTableRowElement))
      throw new Error('Expected the email provider table row.');
    fireEvent.click(within(providerRow).getByRole('button', { name: 'Configure' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Set or replace secret'), {
      target: { value: 'local-smtp-secret' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Save configuration' }));
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    expect(writes[0]).toMatchObject({
      expectedRevision: 0,
      secretValue: 'local-smtp-secret',
      clearSecret: false,
    });
    expect(JSON.stringify(integrations)).not.toContain('local-smtp-secret');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const refreshedProviderRow = (await screen.findByText('Email delivery')).closest('tr');
    if (!(refreshedProviderRow instanceof HTMLTableRowElement))
      throw new Error('Expected the refreshed email provider table row.');
    fireEvent.click(within(refreshedProviderRow).getByRole('button', { name: 'Configure' }));
    expect(
      within(await screen.findByRole('dialog')).getByLabelText('Set or replace secret'),
    ).toHaveValue('');
  });

  it('manages a bounded diagnostic window and renders structured Expert evidence without raw JSON', async () => {
    let started = false;
    const diagnostic = {
      id: 'diag-' + '1'.repeat(48),
      reason: 'Investigate bounded owner timeout',
      startedBy: 'A950',
      startedAt: '2026-11-25T08:00:00Z',
      expiresAt: '2026-11-25T08:15:00Z',
      active: true,
      state: 'Active',
      evidenceCount: 1,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, options?: RequestInit) => {
        if (url.endsWith('/sessions/current'))
          return Promise.resolve(new Response(null, { status: 204 }));
        if (url.endsWith('/sessions') && !url.includes('/diagnostics/'))
          return Promise.resolve(json(session));
        if (url.endsWith('/context')) return Promise.resolve(json(context));
        if (url.endsWith('/topology')) return Promise.resolve(json(topology));
        if (url.endsWith('/readiness')) return Promise.resolve(json({ gates: [] }));
        if (url.endsWith('/audit')) return Promise.resolve(json({ items: [] }));
        if (url.endsWith('/integrations')) return Promise.resolve(json(integrations));
        if (url.endsWith('/organizations')) return Promise.resolve(json({ items: [] }));
        if (url.endsWith('/diagnostics/sessions') && options?.method === 'POST') {
          started = true;
          return Promise.resolve(json(diagnostic));
        }
        if (url.endsWith('/diagnostics/sessions'))
          return Promise.resolve(json({ items: started ? [diagnostic] : [] }));
        if (url.endsWith('/diagnosis'))
          return Promise.resolve(
            json({
              state: 'OBSERVED_FAILURES',
              diagnosticSessionId: diagnostic.id,
              evidenceCount: 1,
              observations: [
                {
                  service: 'uat-gateway',
                  operation: 'owner-call',
                  outcome: 'FAILURE',
                  classification: 'TIMEOUT',
                  occurredAt: '2026-11-25T08:01:00Z',
                  durationMs: 5000,
                },
              ],
              hypotheses: [{ code: 'TIMEOUT', verified: false, evidenceCount: 1 }],
              verifiedCause: null,
              sourceComparisons: [
                {
                  service: 'uat-gateway',
                  status: 'MATCH',
                  expectedCommit: 'a'.repeat(40),
                  observedCommits: ['a'.repeat(40)],
                },
              ],
              remediation: ['VERIFY_CAUSE_BEFORE_REMEDIATION'],
            }),
          );
        throw new Error('Unexpected request: ' + url);
      }),
    );
    render(<PlatformAdministratorPortal />);
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Platform!Password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(await screen.findByText('Diagnostics', { selector: 'span' }));
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Investigate bounded owner timeout' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start Diagnostic Mode' }));
    expect(await screen.findByText(diagnostic.id)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Analyze' }));
    expect(await screen.findByRole('heading', { name: 'Observations' })).toBeVisible();
    expect(
      screen.getByText(
        (_content, node) =>
          node?.tagName === 'LI' &&
          /uat-gateway.*owner-call.*FAILURE.*TIMEOUT/.test(node.textContent),
      ),
    ).toBeVisible();
    expect(
      screen.getByText('No cause is verified by this bounded operational evidence.'),
    ).toBeVisible();
    expect(screen.queryByText(/"diagnosticSessionId"/)).not.toBeInTheDocument();
  });
});
