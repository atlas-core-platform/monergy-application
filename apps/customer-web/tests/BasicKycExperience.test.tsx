import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessApi } from '../src/access/accessApi';
import { KycWorkflow } from '../src/product/BasicKycExperience';
import { validKycCase, validKycView } from '../src/product/basicKycApi';
import type { KycCase, KycChange } from '../src/product/basicKycApi';
const session = {
  tenantId: 'T001',
  actorId: 'A100',
  authenticationContextId: 'session-one',
  subjectVersion: 1,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const policy = {
  revision: 'b'.repeat(64),
  notice: 'Published manual review notice for the customer.',
  reviewers: [{ actorId: 'A300', name: 'Named reviewer' }],
};
const evidence = {
  documentVersionId: 'version-1',
  purpose: 'IDENTITY' as const,
  fileName: 'identity.pdf',
  sha256: 'a'.repeat(64),
};
const row: KycCase = {
  tenantId: 'T001',
  customerId: 'C001',
  customerName: 'Customer',
  ownerActorId: 'A100',
  version: 1,
  state: 'SUBMITTED',
  reviewerId: 'A300',
  reviewerName: 'Named reviewer',
  policyRevision: policy.revision,
  notice: policy.notice,
  evidence: [evidence],
  reason: 'Review requested',
  recordedBy: 'A100',
  recordedAt: '2026-10-21T00:00:00Z',
  operationId: 'c'.repeat(32),
};
const wrap = (api: AccessApi, review = false, key = 'one') => (
  <FoundationProvider appearance="midnight">
    <KycWorkflow
      key={key}
      api={api}
      tenant="T001"
      actor={review ? 'A300' : 'A100'}
      customer="C001"
      review={review}
    />
  </FoundationProvider>
);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('shows unconfigured KYC without inventing a verified status', async () => {
  const api = new AccessApi(session);
  vi.spyOn(api, 'basicKyc').mockResolvedValue({
    tenantId: 'T001',
    customerId: 'C001',
    policy: null,
    current: null,
  });
  render(wrap(api));
  expect(await screen.findByText(/has not configured Basic KYC/)).toBeVisible();
  expect(screen.getByText('Not submitted')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Review submission' })).toBeDisabled();
});
it('requires named reviewer, exact scanned evidence, notice consent and explicit confirmation', async () => {
  const api = new AccessApi(session);
  let saved: KycCase | null = null;
  const call = vi.spyOn(api, 'basicKyc').mockImplementation((_path, method, body) => {
    if (method === 'POST') {
      const c = body as KycChange;
      saved = { ...row, operationId: c.operationId, reason: c.reason };
      return Promise.resolve(saved);
    }
    return Promise.resolve({ tenantId: 'T001', customerId: 'C001', policy, current: saved });
  });
  vi.spyOn(api, 'product').mockResolvedValue({
    items: [
      {
        version: 1,
        contentLength: 123,
        documentId: 'document-1',
        documentVersionId: 'version-1',
        evidenceId: 'evidence-1',
        originalFileName: 'identity.pdf',
        contentType: 'application/pdf',
        contentSha256: evidence.sha256,
        sourceName: 'Upload',
        createdAt: row.recordedAt,
        receivedAt: row.recordedAt,
        metadata: {
          category: 'Identity',
          documentType: null,
          documentDate: null,
          financialYear: null,
          revision: 0,
          updatedBy: null,
          updatedAt: null,
        },
        scanStatus: 'VERIFIED_AT_INTAKE',
        verificationStatus: 'NOT_VERIFIED',
        sourceLocation: null,
        storageMode: 'TEMPORARY_REFERENCE',
        storageLocation: null,
        storageVersionId: null,
      },
    ],
    nextCursor: null,
  });
  render(wrap(api));
  await screen.findByText(policy.notice);
  fireEvent.change(screen.getByLabelText('KYC reviewer'), { target: { value: 'A300' } });
  fireEvent.change(screen.getByLabelText('KYC note'), { target: { value: 'Please review' } });
  fireEvent.click(screen.getByRole('button', { name: 'Choose identity documents' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'identity.pdf' }));
  expect(screen.getByRole('button', { name: 'Review submission' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /I accept this notice/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Review submission' }));
  expect(call.mock.calls.filter((x) => x[1] === 'POST')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm action' }));
  await screen.findByText('Awaiting review');
  const input = call.mock.calls.find((x) => x[1] === 'POST')?.[2] as KycChange;
  expect(input.evidence).toEqual([evidence]);
  expect(input.policyRevision).toBe(policy.revision);
  expect(input.consent).toBe(true);
});
it('freezes uncertain withdrawal and retries the exact operation', async () => {
  const api = new AccessApi(session);
  const call = vi
    .spyOn(api, 'basicKyc')
    .mockImplementation((_path, method) =>
      method === 'POST'
        ? Promise.reject(new Error('lost response'))
        : Promise.resolve({ tenantId: 'T001', customerId: 'C001', policy, current: row }),
    );
  render(wrap(api));
  await screen.findByText('Awaiting review');
  fireEvent.change(screen.getByLabelText('KYC note'), { target: { value: 'Withdraw' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review withdrawal' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm action' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry exact request' }));
  await waitFor(() => {
    expect(call.mock.calls.filter((x) => x[1] === 'POST')).toHaveLength(2);
  });
  const writes = call.mock.calls.filter((x) => x[1] === 'POST');
  expect(writes[0]?.[2]).toEqual(writes[1]?.[2]);
  expect(screen.getByLabelText('KYC note')).toBeDisabled();
  expect(screen.queryByText('Awaiting review')).not.toBeInTheDocument();
});
it('shows assigned reviews with exact document access and a manual-only decision', async () => {
  const api = new AccessApi(session);
  const call = vi
    .spyOn(api, 'basicKyc')
    .mockImplementation((path, method) =>
      method === 'POST'
        ? Promise.reject(new Error('denied'))
        : path.includes('/evidence/')
          ? Promise.reject(new Error('consent required'))
          : Promise.resolve({ items: [row], nextAfter: null }),
    );
  render(wrap(api, true));
  await screen.findByText('Customer');
  expect(screen.getByRole('button', { name: 'Accept manual review' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Download submitted evidence' }));
  await screen.findByText(/Current document permission and customer consent/);
  expect(call.mock.calls.some((x) => x[0] === 'reviews/C001/evidence/version-1')).toBe(true);
  fireEvent.change(screen.getByLabelText('KYC note'), { target: { value: 'Evidence reviewed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Accept manual review' }));
  expect(screen.getByText(/personally reviewed/)).toBeVisible();
  expect(call.mock.calls.filter((x) => x[1] === 'POST')).toHaveLength(0);
});
it('rejects foreign cases and clears private values after refresh denial', async () => {
  const api = new AccessApi(session);
  const call = vi
    .spyOn(api, 'basicKyc')
    .mockResolvedValue({ tenantId: 'T001', customerId: 'C001', policy, current: row });
  render(wrap(api));
  await screen.findByText('Review requested');
  call.mockResolvedValue({
    tenantId: 'T001',
    customerId: 'C001',
    policy,
    current: { ...row, customerId: 'C002' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh KYC' }));
  await screen.findByText(/could not be confirmed/);
  expect(screen.queryByText('Review requested')).not.toBeInTheDocument();
});
it('drops late responses after workspace unmount', async () => {
  const api = new AccessApi(session);
  let finish: (v: unknown) => void = () => undefined;
  const call = vi.spyOn(api, 'basicKyc').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(wrap(api));
  await waitFor(() => {
    expect(call).toHaveBeenCalled();
  });
  view.unmount();
  await act(async () => {
    finish({ tenantId: 'T001', customerId: 'C001', policy, current: row });
    await Promise.resolve();
  });
  expect(screen.queryByText('Review requested')).not.toBeInTheDocument();
});
it('validators reject forged verification state, self review and wrong customer', () => {
  expect(validKycCase(row, 'T001', 'C001')).toBe(true);
  for (const change of [
    { state: 'VERIFIED' },
    { reviewerId: 'A100' },
    { customerId: 'C002' },
    { version: 0 },
  ])
    expect(validKycCase({ ...row, ...change }, 'T001', 'C001')).toBe(false);
  expect(
    validKycView(
      { tenantId: 'T001', customerId: 'C001', policy: null, current: null },
      'T001',
      'C001',
    ),
  ).toBe(true);
});
