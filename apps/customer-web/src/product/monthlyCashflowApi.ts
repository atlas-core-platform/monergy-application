import type { AccessApi } from '../access/accessApi';
import type { ProductLoanRecord } from './productApi';
export interface MonthlyCashflowRecordReference {
  kind: string;
  recordId: string;
  revision: number;
}
export interface MonthlyCashflowLine {
  lineId: string;
  side: string;
  kind: string;
  name: string;
  amount: string | null;
  currency: string;
  valueDate: string | null;
  sourceNote: string;
  record: MonthlyCashflowRecordReference | null;
  member: string;
}
export interface MonthlyCashflowDraft {
  asOfDate: string;
  currency: string;
  lines: MonthlyCashflowLine[];
  incomeComplete: boolean;
  expensesComplete: boolean;
  replacesPositionId: string | null;
  household: string;
}
export interface MonthlyCashflowSource {
  financialFactId: string;
  sourceRevision: number;
  provenanceId: string;
  documentVersionId: string;
  evidenceId: string;
  reviewedBy: string;
  reviewedAt: string;
}
export interface MonthlyCashflowPosition {
  positionId: string;
  operationId: string;
  customerId: string;
  position: MonthlyCashflowDraft;
  lines: { line: MonthlyCashflowLine; source: MonthlyCashflowSource | null }[];
  recordedBy: string;
  recordedAt: string;
}
export interface MonthlyCashflowResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  position: MonthlyCashflowPosition;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  totalIncome: string | null;
  totalExpenses: string | null;
  balance: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export interface MonthlyCashflowPage<T> {
  items: T[];
  hasMore: boolean;
  nextBeforeId: string | null;
}
export const saveMonthlyCashflowPosition = (
  api: AccessApi,
  input: { operationId: string; position: MonthlyCashflowDraft },
) => api.product<MonthlyCashflowPosition>('v1/monthly-cashflow/positions', 'POST', input);
export const calculateMonthlyCashflow = (
  api: AccessApi,
  input: { operationId: string; positionId: string },
) => api.product<MonthlyCashflowResult>('v1/monthly-cashflow/calculations', 'POST', input);
export const getMonthlyCashflowPositions = (
  api: AccessApi,
  beforeId?: string,
  signal?: AbortSignal,
) =>
  api.product<MonthlyCashflowPage<MonthlyCashflowPosition>>(
    'v1/monthly-cashflow/positions' +
      (beforeId === undefined ? '' : '?beforeId=' + encodeURIComponent(beforeId)),
    'GET',
    undefined,
    signal,
  );
export const getMonthlyCashflowResults = (
  api: AccessApi,
  beforeId?: string,
  signal?: AbortSignal,
) =>
  api.product<MonthlyCashflowPage<MonthlyCashflowResult>>(
    'v1/monthly-cashflow/calculations' +
      (beforeId === undefined ? '' : '?beforeId=' + encodeURIComponent(beforeId)),
    'GET',
    undefined,
    signal,
  );
export const getMonthlyCashflowResult = (api: AccessApi, id: string, signal?: AbortSignal) =>
  api.product<MonthlyCashflowResult>(
    'v1/monthly-cashflow/calculations/' + encodeURIComponent(id),
    'GET',
    undefined,
    signal,
  );
export const exactMoney = (value: string, currency: string) => {
  const [whole, cents] = value.split('.');
  const integerPart = whole ?? '';
  const negative = integerPart.startsWith('-');
  const integer = negative ? integerPart.slice(1) : integerPart;
  const groups: string[] = [];
  for (let end = integer.length; end > 0; end -= 3)
    groups.unshift(integer.slice(Math.max(0, end - 3), end));
  return currency + ' ' + (negative ? '-' : '') + groups.join(',') + '.' + (cents ?? '00');
};
export const monthlyCashflowIssues: Record<string, string> = {
  INCOME_INVENTORY_NOT_CONFIRMED:
    'Review and confirm that all income are included, or explicitly confirm that you have no income.',
  EXPENSE_INVENTORY_NOT_CONFIRMED:
    'Review and confirm that all expenses are included, or explicitly confirm that you have no expenses.',
  DUPLICATE_REVIEW_LINES:
    'Reconcile repeated entries for the same person, category and source name.',
  MISSING_VALUE: 'At least one value is missing. Add a reviewed value; a blank value is not zero.',
  MISSING_VALUE_DATE: 'At least one month-end date is missing.',
  MIXED_VALUE_DATES: 'Use whole-month totals for the same completed month.',
  MIXED_CURRENCIES:
    'Use one currency for the complete review. Monergy does not convert currencies here.',
  OVERLAPPING_SOURCE_RECORDS:
    'More than one included record uses the same source figure. Reconcile the overlap before calculating.',
};
const date = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= max &&
  value.trim() === value &&
  !Array.from(value).some(
    (char) => char.charCodeAt(0) < 32 || (char.charCodeAt(0) >= 127 && char.charCodeAt(0) <= 159),
  );
const operation = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{32}$/u.test(value);
export const validMonthlyCashflowMoney = (value: string) =>
  /^(?:0|[1-9]\d{0,11})\.\d{2}$/u.test(value);
const currency = (value: string) => /^[A-Z]{3}$/u.test(value);
const kind = (line: MonthlyCashflowLine) =>
  ['INCOME', 'EXPENSE'].includes(line.side) && text(line.kind, 80) && text(line.member, 80);
export const validMonthlyCashflowDraft = (
  value: MonthlyCashflowDraft | null | undefined,
): value is MonthlyCashflowDraft =>
  value != null &&
  date(value.asOfDate) &&
  new Date(Date.parse(value.asOfDate) + 86400000).getUTCDate() === 1 &&
  text(value.household, 120) &&
  value.asOfDate >= '1900-01-01' &&
  value.asOfDate < new Date().toISOString().slice(0, 10) &&
  currency(value.currency) &&
  typeof value.incomeComplete === 'boolean' &&
  typeof value.expensesComplete === 'boolean' &&
  (value.replacesPositionId === null || text(value.replacesPositionId, 80)) &&
  Array.isArray(value.lines) &&
  value.lines.length <= 200 &&
  value.lines.every(
    (line) =>
      operation(line.lineId) &&
      text(line.name, 120) &&
      text(line.sourceNote, 500) &&
      kind(line) &&
      currency(line.currency) &&
      (line.amount === null || validMonthlyCashflowMoney(line.amount)) &&
      (line.valueDate === null || date(line.valueDate)) &&
      (line.record === null ||
        (text(line.record.recordId, 80) &&
          Number.isInteger(line.record.revision) &&
          line.record.revision > 0 &&
          line.record.kind === line.side)),
  ) &&
  new Set(value.lines.map((line) => line.lineId)).size === value.lines.length &&
  new Set(
    value.lines.flatMap((line) =>
      line.record === null ? [] : [line.record.kind + '|' + line.record.recordId],
    ),
  ).size === value.lines.filter((line) => line.record !== null).length;
export const validMonthlyCashflowPosition = (
  value: MonthlyCashflowPosition | null | undefined,
  customer: string,
): value is MonthlyCashflowPosition =>
  value?.customerId === customer &&
  text(value.positionId, 80) &&
  operation(value.operationId) &&
  text(value.recordedBy, 160) &&
  typeof value.recordedAt === 'string' &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  validMonthlyCashflowDraft(value.position) &&
  Array.isArray(value.lines) &&
  value.lines.length === value.position.lines.length &&
  value.lines.every(
    (entry, i) =>
      JSON.stringify(entry.line) === JSON.stringify(value.position.lines[i]) &&
      (entry.line.record === null
        ? entry.source === null
        : entry.source !== null &&
          text(entry.source.financialFactId, 160) &&
          Number.isInteger(entry.source.sourceRevision) &&
          entry.source.sourceRevision > 0 &&
          text(entry.source.provenanceId, 160) &&
          text(entry.source.documentVersionId, 160) &&
          text(entry.source.evidenceId, 160) &&
          text(entry.source.reviewedBy, 160) &&
          !Number.isNaN(Date.parse(entry.source.reviewedAt))),
  );
export const validMonthlyCashflowResult = (
  value: MonthlyCashflowResult | null | undefined,
  customer: string,
): value is MonthlyCashflowResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  validMonthlyCashflowPosition(value.position, customer) &&
  value.ruleId === 'monergy.monthly-cashflow' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.position.position.incomeComplete &&
      value.position.position.expensesComplete &&
      value.issues.length === 0 &&
      typeof value.totalIncome === 'string' &&
      /^\d{1,15}\.\d{2}$/u.test(value.totalIncome) &&
      typeof value.totalExpenses === 'string' &&
      /^\d{1,15}\.\d{2}$/u.test(value.totalExpenses) &&
      typeof value.balance === 'string' &&
      /^-?\d{1,15}\.\d{2}$/u.test(value.balance)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.totalIncome === null &&
      value.totalExpenses === null &&
      value.balance === null &&
      value.issues.length > 0 &&
      value.issues.length <= 8 &&
      new Set(value.issues).size === value.issues.length &&
      value.issues.every((issue) => issue in monthlyCashflowIssues));
export const validMonthlyCashflowPage = <T>(
  page: MonthlyCashflowPage<T>,
  bound: (item: T) => boolean,
  id: (item: T) => string,
): boolean =>
  Array.isArray(page.items) &&
  page.items.length <= 50 &&
  typeof page.hasMore === 'boolean' &&
  page.items.every(bound) &&
  new Set(page.items.map(id)).size === page.items.length &&
  (page.hasMore
    ? page.items.length === 50 && page.nextBeforeId === id(page.items.at(-1) as T)
    : page.nextBeforeId === null);

export interface MonthlyCashflowComparison {
  earlier: MonthlyCashflowResult;
  later: MonthlyCashflowResult;
  incomeChange: string;
  expenseChange: string;
  balanceChange: string;
}
export const compareMonthlyCashflow = (
  api: AccessApi,
  earlierCalculationId: string,
  laterCalculationId: string,
  signal?: AbortSignal,
) =>
  api.product<MonthlyCashflowComparison>(
    'v1/monthly-cashflow/comparison',
    'POST',
    { earlierCalculationId, laterCalculationId },
    signal,
  );
export interface DebtServiceRatioResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  sourceCalculation: MonthlyCashflowResult;
  debtPaymentLineIds: string[];
  debtPaymentsComplete: boolean;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  monthlyIncome: string | null;
  monthlyDebtPayments: string | null;
  ratioPercent: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export const debtServiceRatioIssues: Record<string, string> = {
  MONTHLY_CASHFLOW_NOT_CALCULATED:
    'The saved monthly cash-flow review needs complete comparable income and expense information.',
  DEBT_PAYMENTS_NOT_CONFIRMED:
    'Confirm that every monthly debt payment in this review is selected.',
  MONTHLY_INCOME_ZERO: 'A ratio cannot be calculated when reviewed monthly income is zero.',
};
export const calculateDebtServiceRatio = (
  api: AccessApi,
  input: {
    operationId: string;
    monthlyCashflowCalculationId: string;
    debtPaymentLineIds: string[];
    debtPaymentsComplete: boolean;
  },
) => api.product<DebtServiceRatioResult>('v1/monthly-cashflow/debt-service-ratios', 'POST', input);
export const getDebtServiceRatios = (api: AccessApi, signal?: AbortSignal) =>
  api.product<MonthlyCashflowPage<DebtServiceRatioResult>>(
    'v1/monthly-cashflow/debt-service-ratios',
    'GET',
    undefined,
    signal,
  );
export const validDebtServiceRatio = (
  value: DebtServiceRatioResult | null | undefined,
  customer: string,
): value is DebtServiceRatioResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  validMonthlyCashflowResult(value.sourceCalculation, customer) &&
  Array.isArray(value.debtPaymentLineIds) &&
  value.debtPaymentLineIds.length <= 200 &&
  value.debtPaymentLineIds.every(operation) &&
  new Set(value.debtPaymentLineIds).size === value.debtPaymentLineIds.length &&
  typeof value.debtPaymentsComplete === 'boolean' &&
  value.ruleId === 'monergy.monthly-debt-service-ratio' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.debtPaymentsComplete &&
      value.issues.length === 0 &&
      typeof value.monthlyIncome === 'string' &&
      validMonthlyCashflowMoney(value.monthlyIncome) &&
      typeof value.monthlyDebtPayments === 'string' &&
      validMonthlyCashflowMoney(value.monthlyDebtPayments) &&
      typeof value.ratioPercent === 'string' &&
      /^\d{1,18}\.\d{2}$/u.test(value.ratioPercent)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.monthlyIncome === null &&
      value.monthlyDebtPayments === null &&
      value.ratioPercent === null &&
      value.issues.length > 0 &&
      value.issues.every((issue) => issue in debtServiceRatioIssues));

export interface DebtToIncomeResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  sourceDebtServiceRatio: DebtServiceRatioResult;
  grossIncomeConfirmed: boolean;
  timeBasis: string;
  incomeBasis: string;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  monthlyDebtObligations: string | null;
  grossMonthlyIncome: string | null;
  ratioPercent: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export const debtToIncomeIssues: Record<string, string> = {
  SOURCE_DEBT_SERVICE_RATIO_NOT_CALCULATED:
    'The exact saved debt-payment review must be calculated first.',
  GROSS_MONTHLY_INCOME_NOT_CONFIRMED:
    'Confirm that this reviewed income is gross monthly income before deductions.',
  GROSS_MONTHLY_INCOME_ZERO: 'DTI cannot be calculated when gross monthly income is zero.',
};
export const calculateDebtToIncome = (
  api: AccessApi,
  input: {
    operationId: string;
    debtServiceRatioCalculationId: string;
    grossIncomeConfirmed: boolean;
  },
) => api.product<DebtToIncomeResult>('v1/monthly-cashflow/debt-to-income-ratios', 'POST', input);
export const getDebtToIncomes = (api: AccessApi, signal?: AbortSignal) =>
  api.product<MonthlyCashflowPage<DebtToIncomeResult>>(
    'v1/monthly-cashflow/debt-to-income-ratios',
    'GET',
    undefined,
    signal,
  );
export const validDebtToIncome = (
  value: DebtToIncomeResult | null | undefined,
  customer: string,
): value is DebtToIncomeResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  validDebtServiceRatio(value.sourceDebtServiceRatio, customer) &&
  typeof value.grossIncomeConfirmed === 'boolean' &&
  value.timeBasis === 'MONTHLY' &&
  value.incomeBasis === 'GROSS_INCOME' &&
  value.ruleId === 'monergy.customer-reviewed-monthly-debt-to-income' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.grossIncomeConfirmed &&
      value.sourceDebtServiceRatio.state === 'CALCULATED' &&
      value.issues.length === 0 &&
      typeof value.monthlyDebtObligations === 'string' &&
      validMonthlyCashflowMoney(value.monthlyDebtObligations) &&
      typeof value.grossMonthlyIncome === 'string' &&
      validMonthlyCashflowMoney(value.grossMonthlyIncome) &&
      typeof value.ratioPercent === 'string' &&
      /^\d{1,18}\.\d{2}$/u.test(value.ratioPercent)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.monthlyDebtObligations === null &&
      value.grossMonthlyIncome === null &&
      value.ratioPercent === null &&
      value.issues.length > 0 &&
      value.issues.every((issue) => issue in debtToIncomeIssues));

export interface MonthlyNetCashflowRateResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  sourceMonthlyCashflow: MonthlyCashflowResult;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  monthlyIncome: string | null;
  monthlyExpenses: string | null;
  netCashflow: string | null;
  ratePercent: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export const monthlyNetCashflowRateIssues: Record<string, string> = {
  MONTHLY_CASHFLOW_NOT_CALCULATED:
    'Complete the saved monthly cash-flow review before calculating this rate.',
  MONTHLY_INCOME_ZERO: 'A rate cannot be calculated when reviewed monthly income is zero.',
};
export const calculateMonthlyNetCashflowRate = (
  api: AccessApi,
  input: { operationId: string; monthlyCashflowCalculationId: string },
) =>
  api.product<MonthlyNetCashflowRateResult>(
    'v1/monthly-cashflow/net-cashflow-rates',
    'POST',
    input,
  );
export const getMonthlyNetCashflowRates = (api: AccessApi, signal?: AbortSignal) =>
  api.product<MonthlyCashflowPage<MonthlyNetCashflowRateResult>>(
    'v1/monthly-cashflow/net-cashflow-rates',
    'GET',
    undefined,
    signal,
  );
export const validMonthlyNetCashflowRate = (
  value: MonthlyNetCashflowRateResult | null | undefined,
  customer: string,
): value is MonthlyNetCashflowRateResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  validMonthlyCashflowResult(value.sourceMonthlyCashflow, customer) &&
  value.ruleId === 'monergy.monthly-net-cashflow-rate' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.sourceMonthlyCashflow.state === 'CALCULATED' &&
      value.issues.length === 0 &&
      typeof value.monthlyIncome === 'string' &&
      validMonthlyCashflowMoney(value.monthlyIncome) &&
      value.monthlyIncome === value.sourceMonthlyCashflow.totalIncome &&
      typeof value.monthlyExpenses === 'string' &&
      validMonthlyCashflowMoney(value.monthlyExpenses) &&
      value.monthlyExpenses === value.sourceMonthlyCashflow.totalExpenses &&
      typeof value.netCashflow === 'string' &&
      /^-?\d{1,15}\.\d{2}$/u.test(value.netCashflow) &&
      value.netCashflow === value.sourceMonthlyCashflow.balance &&
      typeof value.ratePercent === 'string' &&
      /^-?\d{1,18}\.\d{2}$/u.test(value.ratePercent)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.monthlyIncome === null &&
      value.monthlyExpenses === null &&
      value.netCashflow === null &&
      value.ratePercent === null &&
      value.issues.length > 0 &&
      value.issues.length <= 2 &&
      new Set(value.issues).size === value.issues.length &&
      value.issues.every((issue) => issue in monthlyNetCashflowRateIssues));

export interface MonthlyEmiLoanReference {
  loanRecordId: string;
  revision: number;
}
export interface MonthlyEmiShareResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  sourceMonthlyCashflow: MonthlyCashflowResult;
  sourceLoans: ProductLoanRecord[];
  activeLoansComplete: boolean;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  monthlyIncome: string | null;
  monthlyEmi: string | null;
  ratePercent: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export const monthlyEmiShareIssues: Record<string, string> = {
  MONTHLY_CASHFLOW_NOT_CALCULATED: 'Complete this monthly cash-flow result first.',
  ACTIVE_LOANS_NOT_CONFIRMED: 'Confirm that every active loan EMI in this review is selected.',
  NO_ACTIVE_LOANS_SELECTED: 'Select at least one reviewed active loan record.',
  MONTHLY_INCOME_ZERO: 'A percentage cannot be calculated when reviewed monthly income is zero.',
  LOAN_NOT_ACTIVE_FOR_MONTH:
    'Every selected loan must be reviewed as active for this completed month.',
  CURRENCY_MISMATCH: 'Use loan records in the same currency as the monthly cash-flow review.',
};
export const calculateMonthlyEmiShare = (
  api: AccessApi,
  input: {
    operationId: string;
    monthlyCashflowCalculationId: string;
    loans: MonthlyEmiLoanReference[];
    activeLoansComplete: boolean;
  },
) => api.product<MonthlyEmiShareResult>('v1/monthly-cashflow/emi-shares', 'POST', input);
export const getMonthlyEmiShares = (api: AccessApi, signal?: AbortSignal) =>
  api.product<MonthlyCashflowPage<MonthlyEmiShareResult>>(
    'v1/monthly-cashflow/emi-shares',
    'GET',
    undefined,
    signal,
  );
const validLoan = (value: ProductLoanRecord, customer: string) =>
  value.customerId === customer &&
  text(value.loanRecordId, 80) &&
  operation(value.operationId) &&
  Number.isInteger(value.revision) &&
  value.revision > 0 &&
  typeof value.loan.emi === 'number' &&
  Number.isFinite(value.loan.emi) &&
  value.loan.emi >= 0 &&
  currency(value.currency) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  ['UNREVIEWED', 'ACTIVE', 'CLOSED'].includes(value.lifecycleStatus);
export const validMonthlyEmiShare = (
  value: MonthlyEmiShareResult | null | undefined,
  customer: string,
): value is MonthlyEmiShareResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  validMonthlyCashflowResult(value.sourceMonthlyCashflow, customer) &&
  Array.isArray(value.sourceLoans) &&
  value.sourceLoans.length <= 200 &&
  value.sourceLoans.every((x) => validLoan(x, customer)) &&
  new Set(value.sourceLoans.map((x) => x.loanRecordId + '|' + String(x.revision))).size ===
    value.sourceLoans.length &&
  value.ruleId === 'monergy.customer-reviewed-monthly-emi-share' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.activeLoansComplete &&
      value.sourceLoans.length > 0 &&
      value.issues.length === 0 &&
      typeof value.monthlyIncome === 'string' &&
      validMonthlyCashflowMoney(value.monthlyIncome) &&
      value.monthlyIncome === value.sourceMonthlyCashflow.totalIncome &&
      typeof value.monthlyEmi === 'string' &&
      validMonthlyCashflowMoney(value.monthlyEmi) &&
      typeof value.ratePercent === 'string' &&
      /^\d{1,18}\.\d{2}$/u.test(value.ratePercent)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.monthlyIncome === null &&
      value.monthlyEmi === null &&
      value.ratePercent === null &&
      value.issues.length > 0 &&
      value.issues.length <= 5 &&
      new Set(value.issues).size === value.issues.length &&
      value.issues.every((issue) => issue in monthlyEmiShareIssues));

export interface MonthlyDebtServiceCoverageResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  sourceMonthlyCashflow: MonthlyCashflowResult;
  sourceMonthlyEmiShare: MonthlyEmiShareResult;
  debtServiceIncludedInExpenses: boolean;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  monthlyIncome: string | null;
  monthlyExpenses: string | null;
  monthlyEmi: string | null;
  monthlyCashflowBalance: string | null;
  cashAvailableForDebtService: string | null;
  coverageMultiple: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export const monthlyDebtServiceCoverageIssues: Record<string, string> = {
  MONTHLY_CASHFLOW_NOT_CALCULATED: 'Complete the exact saved monthly cash-flow review first.',
  MONTHLY_EMI_SHARE_NOT_CALCULATED: 'Complete the exact saved monthly EMI-share review first.',
  DEBT_SERVICE_IN_EXPENSES_NOT_CONFIRMED:
    'Confirm that the reviewed monthly expenses include every selected EMI in the saved EMI-share receipt.',
  SOURCE_RECEIPTS_DO_NOT_MATCH:
    'Use an EMI-share receipt created from this exact monthly cash-flow result.',
  MONTHLY_EMI_ZERO: 'Coverage cannot be calculated when the selected monthly EMI total is zero.',
};
export const calculateMonthlyDebtServiceCoverage = (
  api: AccessApi,
  input: {
    operationId: string;
    monthlyCashflowCalculationId: string;
    monthlyEmiShareCalculationId: string;
    debtServiceIncludedInExpenses: boolean;
  },
) =>
  api.product<MonthlyDebtServiceCoverageResult>(
    'v1/monthly-cashflow/debt-service-coverages',
    'POST',
    input,
  );
export const getMonthlyDebtServiceCoverages = (api: AccessApi, signal?: AbortSignal) =>
  api.product<MonthlyCashflowPage<MonthlyDebtServiceCoverageResult>>(
    'v1/monthly-cashflow/debt-service-coverages',
    'GET',
    undefined,
    signal,
  );
const signedMoney = (value: string) => /^-?\d{1,18}\.\d{2}$/u.test(value);
export const validMonthlyDebtServiceCoverage = (
  value: MonthlyDebtServiceCoverageResult | null | undefined,
  customer: string,
): value is MonthlyDebtServiceCoverageResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  validMonthlyCashflowResult(value.sourceMonthlyCashflow, customer) &&
  validMonthlyEmiShare(value.sourceMonthlyEmiShare, customer) &&
  typeof value.debtServiceIncludedInExpenses === 'boolean' &&
  value.ruleId === 'monergy.customer-reviewed-monthly-debt-service-coverage' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.debtServiceIncludedInExpenses &&
      value.sourceMonthlyCashflow.state === 'CALCULATED' &&
      value.sourceMonthlyEmiShare.state === 'CALCULATED' &&
      JSON.stringify(value.sourceMonthlyCashflow) ===
        JSON.stringify(value.sourceMonthlyEmiShare.sourceMonthlyCashflow) &&
      value.issues.length === 0 &&
      typeof value.monthlyIncome === 'string' &&
      validMonthlyCashflowMoney(value.monthlyIncome) &&
      value.monthlyIncome === value.sourceMonthlyCashflow.totalIncome &&
      typeof value.monthlyExpenses === 'string' &&
      validMonthlyCashflowMoney(value.monthlyExpenses) &&
      value.monthlyExpenses === value.sourceMonthlyCashflow.totalExpenses &&
      typeof value.monthlyEmi === 'string' &&
      validMonthlyCashflowMoney(value.monthlyEmi) &&
      value.monthlyEmi === value.sourceMonthlyEmiShare.monthlyEmi &&
      typeof value.monthlyCashflowBalance === 'string' &&
      signedMoney(value.monthlyCashflowBalance) &&
      value.monthlyCashflowBalance === value.sourceMonthlyCashflow.balance &&
      typeof value.cashAvailableForDebtService === 'string' &&
      signedMoney(value.cashAvailableForDebtService) &&
      typeof value.coverageMultiple === 'string' &&
      signedMoney(value.coverageMultiple)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.monthlyIncome === null &&
      value.monthlyExpenses === null &&
      value.monthlyEmi === null &&
      value.monthlyCashflowBalance === null &&
      value.cashAvailableForDebtService === null &&
      value.coverageMultiple === null &&
      value.issues.length > 0 &&
      value.issues.length <= 5 &&
      new Set(value.issues).size === value.issues.length &&
      value.issues.every((issue) => issue in monthlyDebtServiceCoverageIssues));
