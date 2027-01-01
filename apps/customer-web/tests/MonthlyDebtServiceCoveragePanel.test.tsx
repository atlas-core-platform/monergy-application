import { FoundationProvider } from '@monergy/ui-foundation';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessApi, AccessApiError } from '../src/access/accessApi';
import MonthlyDebtServiceCoveragePanel from '../src/product/MonthlyDebtServiceCoveragePanel';
import type { ProductLoanRecord } from '../src/product/productApi';
import type {
  MonthlyCashflowLine,
  MonthlyCashflowPosition,
  MonthlyCashflowResult,
  MonthlyDebtServiceCoverageResult,
  MonthlyEmiShareResult,
} from '../src/product/monthlyCashflowApi';

const session = {
  tenantId: 'T001',
  actorId: 'actor-001',
  authenticationContextId: 'session-001',
  subjectVersion: 2,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
const income: MonthlyCashflowLine = {
  lineId: 'a'.repeat(32),
  side: 'INCOME',
  kind: 'SALARY',
  name: 'Salary',
  amount: '10000.00',
  currency: 'INR',
  valueDate: '2026-09-30',
  sourceNote: 'Customer reviewed',
  record: null,
  member: 'Customer',
};
const expense: MonthlyCashflowLine = {
  lineId: 'b'.repeat(32),
  side: 'EXPENSE',
  kind: 'HOUSEHOLD',
  name: 'Household',
  amount: '5000.00',
  currency: 'INR',
  valueDate: '2026-09-30',
  sourceNote: 'Customer reviewed',
  record: null,
  member: 'Customer',
};
const position: MonthlyCashflowPosition = {
  positionId: 'cashflow-position',
  operationId: 'c'.repeat(32),
  customerId: 'customer-1',
  position: {
    asOfDate: '2026-09-30',
    currency: 'INR',
    lines: [income, expense],
    incomeComplete: true,
    expensesComplete: true,
    replacesPositionId: null,
    household: 'Customer household',
  },
  lines: [
    { line: income, source: null },
    { line: expense, source: null },
  ],
  recordedBy: 'actor-001',
  recordedAt: '2026-10-01T00:00:00Z',
};
const cashflow: MonthlyCashflowResult = {
  calculationId: 'cashflow-1',
  operationId: 'd'.repeat(32),
  customerId: 'customer-1',
  position,
  ruleId: 'monergy.monthly-cashflow',
  ruleVersion: '1.0.0',
  definitionHash: 'e'.repeat(64),
  numericSemantics: 'Exact customer-reviewed monthly cash flow.',
  state: 'CALCULATED',
  totalIncome: '10000.00',
  totalExpenses: '5000.00',
  balance: '5000.00',
  issues: [],
  recordedBy: 'actor-001',
  recordedAt: '2026-10-01T00:00:00Z',
};
const loan: ProductLoanRecord = {
  loanRecordId: 'loan-1',
  operationId: '1'.repeat(32),
  customerId: 'customer-1',
  loan: {
    name: 'Home loan',
    lender: 'Bank',
    loanType: 'HOME',
    sanctionAmount: 100000,
    outstanding: 80000,
    interestRatePercent: 8,
    emi: 2500,
    tenureMonths: 60,
    startDate: '2026-01-01',
    endDate: '2030-12-31',
    balanceAsOfDate: '2026-09-30',
    sourceFinancialFactId: 'fact-1',
    sourceRevision: 1,
  },
  currency: 'INR',
  sourceProvenanceId: 'provenance-1',
  documentVersionId: 'document-1',
  evidenceId: 'evidence-1',
  recordedBy: 'actor-001',
  recordedAt: '2026-09-30T00:00:00Z',
  revision: 2,
  lifecycleStatus: 'ACTIVE',
  lifecycleAsOfDate: '2026-09-30',
};
const emiShare: MonthlyEmiShareResult = {
  calculationId: 'emi-share-1',
  operationId: '2'.repeat(32),
  customerId: 'customer-1',
  sourceMonthlyCashflow: cashflow,
  sourceLoans: [loan],
  activeLoansComplete: true,
  ruleId: 'monergy.customer-reviewed-monthly-emi-share',
  ruleVersion: '1.0.0',
  definitionHash: 'f'.repeat(64),
  numericSemantics: 'Exact monthly EMI share from saved records.',
  state: 'CALCULATED',
  monthlyIncome: '10000.00',
  monthlyEmi: '2500.00',
  ratePercent: '25.00',
  issues: [],
  recordedBy: 'actor-001',
  recordedAt: '2026-10-02T00:00:00Z',
};
const receipt = (operationId: string): MonthlyDebtServiceCoverageResult => ({
  calculationId: 'debt-coverage-1',
  operationId,
  customerId: 'customer-1',
  sourceMonthlyCashflow: cashflow,
  sourceMonthlyEmiShare: emiShare,
  debtServiceIncludedInExpenses: true,
  ruleId: 'monergy.customer-reviewed-monthly-debt-service-coverage',
  ruleVersion: '1.0.0',
  definitionHash: '3'.repeat(64),
  numericSemantics: 'Exact descriptive monthly debt-service coverage from saved receipts.',
  state: 'CALCULATED',
  monthlyIncome: '10000.00',
  monthlyExpenses: '5000.00',
  monthlyEmi: '2500.00',
  monthlyCashflowBalance: '5000.00',
  cashAvailableForDebtService: '7500.00',
  coverageMultiple: '3.00',
  issues: [],
  recordedBy: 'actor-001',
  recordedAt: '2026-10-03T00:00:00Z',
});
const page = (items: MonthlyDebtServiceCoverageResult[] = []) => ({
  items,
  hasMore: false,
  nextBeforeId: null,
});
const view = (api: AccessApi) => (
  <FoundationProvider appearance="midnight">
    <MonthlyDebtServiceCoveragePanel
      api={api}
      customerId="customer-1"
      cashflow={cashflow}
      emiShare={emiShare}
    />
  </FoundationProvider>
);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const confirm = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(
    await screen.findByRole('checkbox', { name: /expenses include every selected EMI/ }),
  );
};
it('posts only exact receipt references and displays server-calculated coverage', async () => {
  const api = new AccessApi(session);
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((_path, method, body) =>
      method === 'POST'
        ? Promise.resolve(receipt((body as { operationId: string }).operationId))
        : Promise.resolve(page()),
    );
  render(view(api));
  const user = userEvent.setup();
  await confirm(user);
  await user.click(
    screen.getByRole('button', { name: 'Calculate and save monthly debt-service coverage' }),
  );
  expect(await screen.findByText('3.00×')).toBeVisible();
  expect(screen.getByText(/not verified debt or income/)).toBeVisible();
  const write = request.mock.calls.find(([, method]) => method === 'POST');
  expect(write?.[2]).toEqual(
    expect.objectContaining({
      monthlyCashflowCalculationId: 'cashflow-1',
      monthlyEmiShareCalculationId: 'emi-share-1',
      debtServiceIncludedInExpenses: true,
    }),
  );
  expect(JSON.stringify(write?.[2])).not.toContain('7500');
  expect(Object.keys(write?.[2] as object).sort()).toEqual([
    'debtServiceIncludedInExpenses',
    'monthlyCashflowCalculationId',
    'monthlyEmiShareCalculationId',
    'operationId',
  ]);
});
it('retries one identical frozen request after an uncertain response', async () => {
  const api = new AccessApi(session);
  let attempts = 0;
  const request = vi
    .spyOn(api, 'product')
    .mockImplementation((_path, method, body) =>
      method === 'POST'
        ? ++attempts === 1
          ? Promise.reject(new AccessApiError(503, 'unavailable'))
          : Promise.resolve(receipt((body as { operationId: string }).operationId))
        : Promise.resolve(page()),
    );
  render(view(api));
  const user = userEvent.setup();
  await confirm(user);
  await user.click(
    screen.getByRole('button', { name: 'Calculate and save monthly debt-service coverage' }),
  );
  await screen.findByText(/not confirmed/);
  await user.click(screen.getByRole('button', { name: 'Retry coverage confirmation' }));
  await screen.findByText('3.00×');
  const writes = request.mock.calls.filter(([, method]) => method === 'POST');
  expect(writes).toHaveLength(2);
  expect(writes[0]?.[2]).toEqual(writes[1]?.[2]);
});
it('reopens immutable saved coverage without a duplicate write', async () => {
  const api = new AccessApi(session);
  const request = vi.spyOn(api, 'product').mockResolvedValue(page([receipt('4'.repeat(32))]));
  render(view(api));
  expect(await screen.findByText('3.00×')).toBeVisible();
  expect(request.mock.calls.every(([, method]) => method === 'GET')).toBe(true);
});
