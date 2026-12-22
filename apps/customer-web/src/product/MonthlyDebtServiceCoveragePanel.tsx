import { Alert, Button, Card, Checkbox, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { AccessApi } from '../access/accessApi';
import {
  calculateMonthlyDebtServiceCoverage,
  exactMoney,
  getMonthlyDebtServiceCoverages,
  monthlyDebtServiceCoverageIssues,
  validMonthlyCashflowPage,
  validMonthlyDebtServiceCoverage,
  type MonthlyCashflowResult,
  type MonthlyDebtServiceCoverageResult,
  type MonthlyEmiShareResult,
} from './monthlyCashflowApi';

const operation = () => crypto.randomUUID().replaceAll('-', '');
interface Request {
  operationId: string;
  monthlyCashflowCalculationId: string;
  monthlyEmiShareCalculationId: string;
  debtServiceIncludedInExpenses: boolean;
}
export default function MonthlyDebtServiceCoveragePanel({
  api,
  customerId,
  cashflow,
  emiShare,
}: {
  api: AccessApi;
  customerId: string;
  cashflow: MonthlyCashflowResult;
  emiShare: MonthlyEmiShareResult;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [saved, setSaved] = useState<MonthlyDebtServiceCoverageResult | null>(null);
  const [pending, setPending] = useState<Request | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    void getMonthlyDebtServiceCoverages(api, controller.signal)
      .then((history) => {
        if (
          !validMonthlyCashflowPage(
            history,
            (item) => validMonthlyDebtServiceCoverage(item, customerId),
            (item) => item.calculationId,
          )
        )
          throw new Error('Invalid response');
        if (active.current)
          setSaved(
            history.items.find(
              (x) =>
                x.sourceMonthlyCashflow.calculationId === cashflow.calculationId &&
                x.sourceMonthlyEmiShare.calculationId === emiShare.calculationId,
            ) ?? null,
          );
      })
      .catch(() => {
        if (active.current && !controller.signal.aborted)
          setError(
            'Saved monthly debt-service coverage history could not be confirmed under your current access.',
          );
      });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [api, customerId, cashflow.calculationId, emiShare.calculationId]);
  const submit = async () => {
    if (busy || cashflow.state !== 'CALCULATED' || emiShare.state !== 'CALCULATED' || !confirmed)
      return;
    const request = pending ?? {
      operationId: operation(),
      monthlyCashflowCalculationId: cashflow.calculationId,
      monthlyEmiShareCalculationId: emiShare.calculationId,
      debtServiceIncludedInExpenses: true,
    };
    setPending(request);
    setBusy(true);
    setError('');
    try {
      const value = await calculateMonthlyDebtServiceCoverage(api, request);
      if (
        !validMonthlyDebtServiceCoverage(value, customerId) ||
        value.operationId !== request.operationId ||
        value.sourceMonthlyCashflow.calculationId !== cashflow.calculationId ||
        value.sourceMonthlyEmiShare.calculationId !== emiShare.calculationId
      )
        throw new Error('Invalid confirmation');
      if (active.current) {
        setSaved(value);
        setPending(null);
      }
    } catch {
      if (active.current)
        setError(
          'The saved monthly debt-service coverage was not confirmed. Retry the same request before changing the confirmation.',
        );
    } finally {
      if (active.current) setBusy(false);
    }
  };
  const currency = cashflow.position.position.currency;
  return (
    <section aria-label="Monthly debt-service coverage">
      <h4>Monthly debt-service coverage</h4>
      <p>
        Compare cash available for selected debt service with the exact selected monthly EMI total.
        Cash available equals this reviewed monthly balance plus the selected EMI total.
      </p>
      <p>
        This is descriptive customer-reviewed personal cash-flow coverage. It is not verified debt
        or income, formal lender or business DSCR, a threshold, eligibility, underwriting,
        recommendation or advice.
      </p>
      <Checkbox
        disabled={Boolean(pending)}
        checked={confirmed}
        onChange={(event) => {
          setConfirmed(event.target.checked);
        }}
      >
        I confirm that this reviewed month&apos;s expenses include every selected EMI in the saved
        EMI-share receipt.
      </Checkbox>
      <div>
        <Button
          type="primary"
          loading={busy}
          disabled={
            cashflow.state !== 'CALCULATED' || emiShare.state !== 'CALCULATED' || !confirmed
          }
          onClick={() => {
            void submit();
          }}
        >
          {pending
            ? 'Retry coverage confirmation'
            : 'Calculate and save monthly debt-service coverage'}
        </Button>
      </div>
      {error && <Alert type="error" title={error} />}{' '}
      {saved && (
        <Card size="small" style={{ marginBlock: 12 }}>
          <Tag>Customer-reviewed inputs</Tag>
          {saved.state === 'CALCULATED' &&
          saved.monthlyIncome &&
          saved.monthlyExpenses &&
          saved.monthlyEmi &&
          saved.monthlyCashflowBalance &&
          saved.cashAvailableForDebtService &&
          saved.coverageMultiple ? (
            <>
              <dl>
                <dt>Reviewed monthly income</dt>
                <dd>{exactMoney(saved.monthlyIncome, currency)}</dd>
                <dt>Reviewed monthly expenses</dt>
                <dd>{exactMoney(saved.monthlyExpenses, currency)}</dd>
                <dt>Reviewed monthly balance</dt>
                <dd>{exactMoney(saved.monthlyCashflowBalance, currency)}</dd>
                <dt>Selected monthly EMIs</dt>
                <dd>{exactMoney(saved.monthlyEmi, currency)}</dd>
                <dt>Cash available for selected debt service</dt>
                <dd>{exactMoney(saved.cashAvailableForDebtService, currency)}</dd>
                <dt>Monthly debt-service coverage</dt>
                <dd>{saved.coverageMultiple}×</dd>
              </dl>
              <p>
                Coverage = (reviewed monthly balance + selected monthly EMIs) ÷ selected monthly
                EMIs.
              </p>
            </>
          ) : (
            <Alert
              type="info"
              title="More information is needed"
              description={
                <ul>
                  {saved.issues.map((issue) => (
                    <li key={issue}>{monthlyDebtServiceCoverageIssues[issue]}</li>
                  ))}
                </ul>
              }
            />
          )}
          <p>
            Month end {saved.sourceMonthlyCashflow.position.position.asOfDate} · Cash-flow receipt{' '}
            {saved.sourceMonthlyCashflow.calculationId} · EMI-share receipt{' '}
            {saved.sourceMonthlyEmiShare.calculationId} · Saved {saved.recordedAt}
          </p>
          <details>
            <summary>Calculation details</summary>
            <p>{saved.numericSemantics}</p>
            <p>
              Rule: {saved.ruleId} · Definition: {saved.definitionHash}
            </p>
            <p>Calculation: {saved.calculationId}</p>
          </details>
        </Card>
      )}
    </section>
  );
}
