import type { AccessApi } from '../access/accessApi';
import { validMonthlyCashflowResult, type MonthlyCashflowResult } from './monthlyCashflowApi';
export interface NetWorthRecordReference {
  kind: string;
  recordId: string;
  revision: number;
}
export interface NetWorthLine {
  lineId: string;
  side: string;
  kind: string;
  name: string;
  amount: string | null;
  currency: string;
  valueDate: string | null;
  sourceNote: string;
  record: NetWorthRecordReference | null;
}
export interface NetWorthDraft {
  asOfDate: string;
  currency: string;
  lines: NetWorthLine[];
  assetsComplete: boolean;
  liabilitiesComplete: boolean;
  replacesPositionId: string | null;
}
export interface NetWorthSource {
  financialFactId: string;
  sourceRevision: number;
  provenanceId: string;
  documentVersionId: string;
  evidenceId: string;
  reviewedBy: string;
  reviewedAt: string;
}
export interface NetWorthPosition {
  positionId: string;
  operationId: string;
  customerId: string;
  position: NetWorthDraft;
  lines: { line: NetWorthLine; source: NetWorthSource | null }[];
  recordedBy: string;
  recordedAt: string;
}
export interface NetWorthResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  position: NetWorthPosition;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  totalAssets: string | null;
  totalLiabilities: string | null;
  netWorth: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export interface NetWorthPage<T> {
  items: T[];
  hasMore: boolean;
  nextBeforeId: string | null;
}
export interface LiquidityRatioResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  sourceNetWorth: NetWorthResult;
  sourceMonthlyCashflow: MonthlyCashflowResult;
  liquidAssetLineIds: string[];
  liquidAssetsComplete: boolean;
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  liquidAssets: string | null;
  monthlyExpenses: string | null;
  ratioMonths: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export interface AssetAllocationCategory {
  category: string;
  amount: string;
  percentage: string;
}
export interface AssetAllocationResult {
  calculationId: string;
  operationId: string;
  customerId: string;
  sourceNetWorth: NetWorthResult;
  categories: AssetAllocationCategory[];
  ruleId: string;
  ruleVersion: string;
  definitionHash: string;
  numericSemantics: string;
  state: string;
  totalAssets: string | null;
  issues: string[];
  recordedBy: string;
  recordedAt: string;
}
export const saveNetWorthPosition = (
  api: AccessApi,
  input: { operationId: string; position: NetWorthDraft },
) => api.product<NetWorthPosition>('v1/net-worth/positions', 'POST', input);
export const calculateNetWorth = (
  api: AccessApi,
  input: { operationId: string; positionId: string },
) => api.product<NetWorthResult>('v1/net-worth/calculations', 'POST', input);
export const getNetWorthPositions = (api: AccessApi, beforeId?: string, signal?: AbortSignal) =>
  api.product<NetWorthPage<NetWorthPosition>>(
    'v1/net-worth/positions' +
      (beforeId === undefined ? '' : '?beforeId=' + encodeURIComponent(beforeId)),
    'GET',
    undefined,
    signal,
  );
export const getNetWorthResults = (api: AccessApi, beforeId?: string, signal?: AbortSignal) =>
  api.product<NetWorthPage<NetWorthResult>>(
    'v1/net-worth/calculations' +
      (beforeId === undefined ? '' : '?beforeId=' + encodeURIComponent(beforeId)),
    'GET',
    undefined,
    signal,
  );
export const getNetWorthResult = (api: AccessApi, id: string, signal?: AbortSignal) =>
  api.product<NetWorthResult>(
    'v1/net-worth/calculations/' + encodeURIComponent(id),
    'GET',
    undefined,
    signal,
  );
export const calculateLiquidityRatio = (
  api: AccessApi,
  input: {
    operationId: string;
    netWorthCalculationId: string;
    monthlyCashflowCalculationId: string;
    liquidAssetLineIds: string[];
    liquidAssetsComplete: boolean;
  },
) => api.product<LiquidityRatioResult>('v1/net-worth/liquidity-ratios', 'POST', input);
export const getLiquidityRatios = (api: AccessApi, beforeId?: string, signal?: AbortSignal) =>
  api.product<NetWorthPage<LiquidityRatioResult>>(
    'v1/net-worth/liquidity-ratios' +
      (beforeId === undefined ? '' : '?beforeId=' + encodeURIComponent(beforeId)),
    'GET',
    undefined,
    signal,
  );
export const calculateAssetAllocation = (
  api: AccessApi,
  input: { operationId: string; netWorthCalculationId: string },
) => api.product<AssetAllocationResult>('v1/net-worth/asset-allocations', 'POST', input);
export const getAssetAllocations = (api: AccessApi, beforeId?: string, signal?: AbortSignal) =>
  api.product<NetWorthPage<AssetAllocationResult>>(
    'v1/net-worth/asset-allocations' +
      (beforeId === undefined ? '' : '?beforeId=' + encodeURIComponent(beforeId)),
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
export const netWorthIssues: Record<string, string> = {
  ASSET_INVENTORY_NOT_CONFIRMED:
    'Review and confirm that all assets are included, or explicitly confirm that you have no assets.',
  LIABILITY_INVENTORY_NOT_CONFIRMED:
    'Review and confirm that all liabilities are included, or explicitly confirm that you have no liabilities.',
  MISSING_VALUE: 'At least one value is missing. Add a reviewed value; a blank value is not zero.',
  MISSING_VALUE_DATE: 'At least one valuation date is missing.',
  MIXED_VALUE_DATES: 'Use values and outstanding balances dated the same day as this review.',
  MIXED_CURRENCIES:
    'Use one currency for the complete review. Monergy does not convert currencies here.',
  OVERLAPPING_SOURCE_RECORDS:
    'More than one included record uses the same source figure. Reconcile the overlap before calculating.',
};
export const liquidityRatioIssues: Record<string, string> = {
  NET_WORTH_NOT_CALCULATED:
    'Complete the selected net worth calculation before calculating liquidity.',
  MONTHLY_CASHFLOW_NOT_CALCULATED: 'Select a complete monthly cash-flow calculation.',
  LIQUID_ASSETS_NOT_CONFIRMED:
    'Confirm that every cash and bank-account asset in this reviewed inventory is selected.',
  LIQUID_ASSET_SELECTION_INCOMPLETE:
    'The selection does not include every cash and bank-account asset in this exact reviewed inventory.',
  CURRENCIES_DIFFER:
    'Use net worth and monthly expense sources in the same currency. Monergy does not convert currencies here.',
  MONTHLY_EXPENSES_ZERO:
    'The selected month has no reviewed expenses, so a liquidity ratio is not produced.',
};
export const assetAllocationIssues: Record<string, string> = {
  NET_WORTH_NOT_CALCULATED:
    'Complete the selected net worth calculation before calculating asset allocation.',
  TOTAL_ASSETS_ZERO:
    'This reviewed inventory has no positive asset value, so an asset allocation is not produced.',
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
export const validNetWorthMoney = (value: string) => /^(?:0|[1-9]\d{0,11})\.\d{2}$/u.test(value);
const currency = (value: string) => /^[A-Z]{3}$/u.test(value);
const kind = (line: NetWorthLine) =>
  line.side === 'ASSET'
    ? ['CASH', 'BANK_ACCOUNT', 'INVESTMENT', 'PROPERTY', 'VEHICLE', 'OTHER_ASSET'].includes(
        line.kind,
      )
    : line.side === 'LIABILITY' && ['LOAN', 'CREDIT_CARD', 'OTHER_LIABILITY'].includes(line.kind);
export const validNetWorthDraft = (
  value: NetWorthDraft | null | undefined,
): value is NetWorthDraft =>
  value != null &&
  date(value.asOfDate) &&
  value.asOfDate >= '1900-01-01' &&
  value.asOfDate <= new Date(Date.now() + 14 * 60 * 60 * 1000).toISOString().slice(0, 10) &&
  currency(value.currency) &&
  typeof value.assetsComplete === 'boolean' &&
  typeof value.liabilitiesComplete === 'boolean' &&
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
      (line.amount === null || validNetWorthMoney(line.amount)) &&
      (line.valueDate === null || date(line.valueDate)) &&
      (line.record === null ||
        (text(line.record.recordId, 80) &&
          Number.isInteger(line.record.revision) &&
          line.record.revision > 0 &&
          (line.side === 'ASSET'
            ? line.record.kind === line.kind &&
              ['INVESTMENT', 'PROPERTY', 'VEHICLE'].includes(line.record.kind)
            : line.record.kind === 'LIABILITY'))),
  ) &&
  new Set(value.lines.map((line) => line.lineId)).size === value.lines.length &&
  new Set(
    value.lines.flatMap((line) =>
      line.record === null ? [] : [line.record.kind + '|' + line.record.recordId],
    ),
  ).size === value.lines.filter((line) => line.record !== null).length;
export const validNetWorthPosition = (
  value: NetWorthPosition | null | undefined,
  customer: string,
): value is NetWorthPosition =>
  value?.customerId === customer &&
  text(value.positionId, 80) &&
  operation(value.operationId) &&
  text(value.recordedBy, 160) &&
  typeof value.recordedAt === 'string' &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  validNetWorthDraft(value.position) &&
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
export const validNetWorthResult = (
  value: NetWorthResult | null | undefined,
  customer: string,
): value is NetWorthResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  validNetWorthPosition(value.position, customer) &&
  value.ruleId === 'monergy.net-worth' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.issues.length === 0 &&
      typeof value.totalAssets === 'string' &&
      /^\d{1,15}\.\d{2}$/u.test(value.totalAssets) &&
      typeof value.totalLiabilities === 'string' &&
      /^\d{1,15}\.\d{2}$/u.test(value.totalLiabilities) &&
      typeof value.netWorth === 'string' &&
      /^-?\d{1,15}\.\d{2}$/u.test(value.netWorth)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.totalAssets === null &&
      value.totalLiabilities === null &&
      value.netWorth === null &&
      value.issues.length > 0 &&
      value.issues.length <= 7 &&
      new Set(value.issues).size === value.issues.length &&
      value.issues.every((issue) => issue in netWorthIssues));
export const validLiquidityRatio = (
  value: LiquidityRatioResult | null | undefined,
  customer: string,
): value is LiquidityRatioResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  validNetWorthResult(value.sourceNetWorth, customer) &&
  validMonthlyCashflowResult(value.sourceMonthlyCashflow, customer) &&
  Array.isArray(value.liquidAssetLineIds) &&
  value.liquidAssetLineIds.length <= 200 &&
  value.liquidAssetLineIds.every(operation) &&
  new Set(value.liquidAssetLineIds).size === value.liquidAssetLineIds.length &&
  value.liquidAssetLineIds.every((id) =>
    value.sourceNetWorth.position.position.lines.some(
      (line) =>
        line.lineId === id &&
        line.side === 'ASSET' &&
        ['CASH', 'BANK_ACCOUNT'].includes(line.kind) &&
        line.amount !== null,
    ),
  ) &&
  typeof value.liquidAssetsComplete === 'boolean' &&
  value.ruleId === 'monergy.liquidity-ratio' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.liquidAssetsComplete &&
      value.sourceNetWorth.state === 'CALCULATED' &&
      value.sourceMonthlyCashflow.state === 'CALCULATED' &&
      value.sourceNetWorth.position.position.currency ===
        value.sourceMonthlyCashflow.position.position.currency &&
      value.issues.length === 0 &&
      typeof value.liquidAssets === 'string' &&
      /^\d{1,18}\.\d{2}$/u.test(value.liquidAssets) &&
      typeof value.monthlyExpenses === 'string' &&
      /^\d{1,18}\.\d{2}$/u.test(value.monthlyExpenses) &&
      typeof value.ratioMonths === 'string' &&
      /^\d{1,29}\.\d{2}$/u.test(value.ratioMonths)
    : value.state === 'INSUFFICIENT_DATA' &&
      value.liquidAssets === null &&
      value.monthlyExpenses === null &&
      value.ratioMonths === null &&
      value.issues.length > 0 &&
      value.issues.length <= 6 &&
      new Set(value.issues).size === value.issues.length &&
      value.issues.every((issue) => issue in liquidityRatioIssues));
const assetCategories = [
  'BANK_ACCOUNT',
  'CASH',
  'INVESTMENT',
  'OTHER_ASSET',
  'PROPERTY',
  'VEHICLE',
];
export const validAssetAllocation = (
  value: AssetAllocationResult | null | undefined,
  customer: string,
): value is AssetAllocationResult =>
  value?.customerId === customer &&
  text(value.calculationId, 80) &&
  operation(value.operationId) &&
  text(value.recordedBy, 160) &&
  !Number.isNaN(Date.parse(value.recordedAt)) &&
  validNetWorthResult(value.sourceNetWorth, customer) &&
  value.ruleId === 'monergy.asset-allocation' &&
  value.ruleVersion === '1.0.0' &&
  /^[a-f0-9]{64}$/u.test(value.definitionHash) &&
  text(value.numericSemantics, 1000) &&
  Array.isArray(value.categories) &&
  Array.isArray(value.issues) &&
  (value.state === 'CALCULATED'
    ? value.sourceNetWorth.state === 'CALCULATED' &&
      value.totalAssets === value.sourceNetWorth.totalAssets &&
      value.issues.length === 0 &&
      value.categories.length >= 1 &&
      value.categories.length <= 6 &&
      value.categories.every(
        (item) =>
          assetCategories.includes(item.category) &&
          /^\d{1,18}\.\d{2}$/u.test(item.amount) &&
          item.amount !== '0.00' &&
          /^(?:\d{1,2}|100)\.\d{2}$/u.test(item.percentage),
      ) &&
      new Set(value.categories.map((item) => item.category)).size === value.categories.length &&
      value.categories.map((item) => item.category).join('|') ===
        value.categories
          .map((item) => item.category)
          .toSorted()
          .join('|')
    : value.state === 'INSUFFICIENT_DATA' &&
      value.totalAssets === null &&
      value.categories.length === 0 &&
      value.issues.length > 0 &&
      value.issues.length <= 2 &&
      new Set(value.issues).size === value.issues.length &&
      value.issues.every((issue) => issue in assetAllocationIssues));
export const validNetWorthPage = <T>(
  page: NetWorthPage<T>,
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
