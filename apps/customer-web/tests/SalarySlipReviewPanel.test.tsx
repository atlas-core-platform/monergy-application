import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { AccessApi } from '../src/access/accessApi';
import { SalarySlipReviewPanel } from '../src/product/SalarySlipReviewPanel';
import type { SalarySlipReviewCandidate } from '../src/product/productApi';

afterEach(cleanup);

const candidate: SalarySlipReviewCandidate = {
  sourceFactId: 'sf-review',
  customerId: 'customer-001',
  extractedAmount: 12345.67,
  suggestedCurrency: null,
  currencyBasis: 'CONFLICT',
  effectiveDate: '2024-02-29',
  dateBasis: 'PAYROLL_PERIOD_END',
  periodStart: '2024-02-01',
  periodEnd: '2024-02-29',
  paymentDate: null,
  sourceLocation: 'Salary slip OCR: page 1, line 4',
  confidence: 0.95,
  evidenceId: 'evidence-001',
  documentVersionId: 'version-001',
  extractionVersion: 'salary-slip-review/1.0.0',
};

it('requires explicit currency and confirmation and preserves corrected amount', async () => {
  const product = vi.fn().mockResolvedValue({ profile: { revision: 1, facts: [] }, confirmed: 1 });
  const onConfirmed = vi.fn();
  const user = userEvent.setup();
  render(
    <SalarySlipReviewPanel
      api={{ product } as unknown as AccessApi}
      jobId="job-processing-001"
      candidates={[candidate]}
      onConfirmed={onConfirmed}
    />,
  );
  expect(screen.getByText('Actual payment date is unknown.')).toBeVisible();
  const add = screen.getByRole('button', { name: 'Confirm and add to Financial information' });
  expect(add).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('Currency', { exact: true }), 'USD');
  const confirmation = screen.getByRole('checkbox');
  await user.click(confirmation);
  const amount = screen.getByLabelText('Net pay amount');
  await user.clear(amount);
  await user.type(amount, '12346.25');
  expect(confirmation).not.toBeChecked();
  expect(add).toBeDisabled();
  expect(product).not.toHaveBeenCalled();
  await user.click(confirmation);
  expect(add).toBeEnabled();
  await user.click(add);
  await waitFor(() => {
    expect(onConfirmed).toHaveBeenCalledOnce();
  });
  expect(product).toHaveBeenCalledWith(
    'v1/financial-profile/from-processing/job-processing-001',
    'POST',
    expect.objectContaining({
      sourceFactIds: ['sf-review'],
      salaryReviews: [
        { sourceFactId: 'sf-review', currency: 'USD', amount: 12346.25, confirmed: true },
      ],
    }),
    undefined,
  );
});

it('does not submit invalid amounts or claim success after an owner failure', async () => {
  const product = vi.fn().mockRejectedValue(new Error('unavailable'));
  const onConfirmed = vi.fn();
  const user = userEvent.setup();
  render(
    <SalarySlipReviewPanel
      api={{ product } as unknown as AccessApi}
      jobId="job-processing-001"
      candidates={[{ ...candidate, suggestedCurrency: 'EUR', currencyBasis: 'CONTEXT' }]}
      onConfirmed={onConfirmed}
    />,
  );
  const amount = screen.getByLabelText('Net pay amount');
  const add = screen.getByRole('button', { name: 'Confirm and add to Financial information' });
  await user.clear(amount);
  await user.type(amount, '-1');
  await user.click(screen.getByRole('checkbox'));
  expect(add).toBeDisabled();
  await user.clear(amount);
  await user.type(amount, '100');
  await user.click(screen.getByRole('checkbox'));
  await user.click(add);
  expect(await screen.findByRole('alert')).toHaveTextContent('not confirmed');
  expect(onConfirmed).not.toHaveBeenCalled();
});
