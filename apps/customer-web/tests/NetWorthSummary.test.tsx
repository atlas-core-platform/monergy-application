import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessApi } from '../src/access/accessApi';
import NetWorthSummary from '../src/product/NetWorthSummary';
import type { NetWorthResult } from '../src/product/netWorthApi';
const session = {
  tenantId: 'T001',
  actorId: 'actor-001',
  authenticationContextId: 'session-001',
  subjectVersion: 2,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const position = {
  positionId: 'position-saved',
  operationId: 'a'.repeat(32),
  customerId: 'reference-customer',
  position: {
    asOfDate: '2026-10-01',
    currency: 'INR',
    lines: [],
    assetsComplete: true,
    liabilitiesComplete: true,
    replacesPositionId: null,
  },
  lines: [],
  recordedBy: 'actor-001',
  recordedAt: '2026-10-20T00:00:00Z',
};
const result: NetWorthResult = {
  calculationId: 'networth-saved',
  operationId: 'b'.repeat(32),
  customerId: position.customerId,
  position,
  ruleId: 'monergy.net-worth',
  ruleVersion: '1.0.0',
  definitionHash: 'a'.repeat(64),
  numericSemantics: 'Reviewed exact decimal assets minus liabilities',
  state: 'CALCULATED',
  totalAssets: '0.00',
  totalLiabilities: '0.00',
  netWorth: '0.00',
  issues: [] as string[],
  recordedBy: 'actor-001',
  recordedAt: '2026-10-20T00:00:00Z',
};
const page = (items: (typeof result)[] = []) => ({ items, hasMore: false, nextBeforeId: null });
const view = (api: AccessApi, customerId = position.customerId) => (
  <FoundationProvider appearance="midnight">
    <NetWorthSummary api={api} customerId={customerId} />
  </FoundationProvider>
);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('shows the latest saved value with its exact valuation date and review basis', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(page([result]));
  render(view(api));
  expect(await screen.findByText('INR 0.00')).toBeVisible();
  expect(screen.getByText('Latest saved customer review')).toBeVisible();
  expect(screen.getByText('Valuation date: 2026-10-01 · INR')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Review net worth and saved sources' })).toHaveAttribute(
    'href',
    '/net-worth',
  );
});
it('does not turn an empty calculation history into a zero balance', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(page());
  render(view(api));
  expect(await screen.findByText(/No reviewed net worth calculation yet/)).toBeVisible();
  expect(screen.queryByText('INR 0.00')).not.toBeInTheDocument();
});
it('keeps the latest incomplete review visible instead of substituting an older calculated balance', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(
    page([
      {
        ...result,
        calculationId: 'networth-incomplete',
        position: { ...position, position: { ...position.position, assetsComplete: false } },
        state: 'INSUFFICIENT_DATA',
        totalAssets: null,
        totalLiabilities: null,
        netWorth: null,
        issues: ['ASSET_INVENTORY_NOT_CONFIRMED'],
      },
      result,
    ]),
  );
  render(view(api));
  expect(await screen.findByText(/More information is needed/)).toBeVisible();
  expect(screen.queryByText('INR 0.00')).not.toBeInTheDocument();
});
it('keeps an unavailable result distinct from no saved calculation', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockRejectedValue(new Error('unavailable'));
  render(view(api));
  expect(await screen.findByText(/Saved net worth is unavailable/)).toBeVisible();
  expect(screen.queryByText(/No reviewed net worth calculation yet/)).not.toBeInTheDocument();
});
it('rejects foreign-customer results', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'product').mockResolvedValue(page([{ ...result, customerId: 'foreign' }]));
  render(view(api));
  expect(await screen.findByText(/Saved net worth is unavailable/)).toBeVisible();
  expect(screen.queryByText('INR 0.00')).not.toBeInTheDocument();
});
it('discards late prior-customer results even when transport ignores cancellation', async () => {
  const api = new AccessApi(session);
  let finish: (value: unknown) => void = () => undefined;
  const request = vi.spyOn(api, 'product').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const mounted = render(view(api));
  await act(async () => {
    await Promise.resolve();
  });
  const old = finish;
  request.mockResolvedValue(page());
  mounted.rerender(view(api, 'another-customer'));
  await act(async () => {
    old(page([result]));
    await Promise.resolve();
  });
  expect(await screen.findByText(/No reviewed net worth calculation yet/)).toBeVisible();
  expect(screen.queryByText('INR 0.00')).not.toBeInTheDocument();
});
