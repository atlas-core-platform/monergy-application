import { Alert, Button, Card, Checkbox, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { AccessApi } from '../access/accessApi';
import {
  calculateDebtToIncome,
  debtToIncomeIssues,
  exactMoney,
  getDebtToIncomes,
  validDebtToIncome,
  validMonthlyCashflowPage,
  type DebtServiceRatioResult,
  type DebtToIncomeResult,
} from './monthlyCashflowApi';

const operation = () => crypto.randomUUID().replaceAll('-', '');
export default function DebtToIncomePanel({
  api,
  customerId,
  source,
}: {
  api: AccessApi;
  customerId: string;
  source: DebtServiceRatioResult;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [saved, setSaved] = useState<DebtToIncomeResult | null>(null);
  const [pending, setPending] = useState<{
    operationId: string;
    debtServiceRatioCalculationId: string;
    grossIncomeConfirmed: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    void getDebtToIncomes(api, controller.signal)
      .then((page) => {
        if (
          !validMonthlyCashflowPage(
            page,
            (x) => validDebtToIncome(x, customerId),
            (x) => x.calculationId,
          )
        )
          throw new Error('Invalid history');
        const latest = page.items.find(
          (x) => x.sourceDebtServiceRatio.calculationId === source.calculationId,
        );
        if (active.current && latest) setSaved(latest);
      })
      .catch(() => {
        if (active.current && !controller.signal.aborted)
          setError('Saved DTI history could not be confirmed under your current access.');
      });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [api, customerId, source.calculationId]);
  const submit = async () => {
    if (busy || source.state !== 'CALCULATED' || (pending === null && !confirmed)) return;
    const request = pending ?? {
      operationId: operation(),
      debtServiceRatioCalculationId: source.calculationId,
      grossIncomeConfirmed: confirmed,
    };
    setPending(request);
    setBusy(true);
    setError('');
    try {
      const value = await calculateDebtToIncome(api, request);
      if (
        !validDebtToIncome(value, customerId) ||
        value.operationId !== request.operationId ||
        value.sourceDebtServiceRatio.calculationId !== source.calculationId ||
        value.grossIncomeConfirmed !== request.grossIncomeConfirmed
      )
        throw new Error('Invalid confirmation');
      if (active.current) {
        setSaved(value);
        setPending(null);
      }
    } catch {
      if (active.current)
        setError(
          'The saved DTI was not confirmed. Retry the same request before creating another calculation.',
        );
    } finally {
      if (active.current) setBusy(false);
    }
  };
  const currency = source.sourceCalculation.position.position.currency;
  return (
    <section aria-label="Monthly debt-to-income ratio">
      <h4>Monthly debt-to-income ratio</h4>
      <p>
        This uses the exact debt-payment selection above. Confirm only if the reviewed monthly
        income is your gross income before deductions. The result is customer-reviewed and is not
        independent verification, lender underwriting, eligibility, a credit decision,
        recommendation or advice.
      </p>
      {source.state !== 'CALCULATED' && (
        <Alert type="info" title="Complete the debt-payment review before calculating DTI." />
      )}
      <Checkbox
        checked={confirmed}
        disabled={busy || pending !== null || source.state !== 'CALCULATED'}
        onChange={(event) => {
          setConfirmed(event.target.checked);
        }}
      >
        I confirm that the reviewed income in this exact month is my gross monthly income before
        deductions.
      </Checkbox>
      <div>
        <Button
          type="primary"
          loading={busy}
          disabled={source.state !== 'CALCULATED' || (pending === null && !confirmed)}
          onClick={() => {
            void submit();
          }}
        >
          {pending ? 'Retry DTI confirmation' : 'Calculate and save monthly DTI'}
        </Button>
      </div>
      {error && <Alert type="error" title={error} />}
      {saved && (
        <Card size="small" style={{ marginBlock: 12 }}>
          <Tag>Customer-reviewed inputs</Tag>
          {saved.state === 'CALCULATED' &&
          saved.monthlyDebtObligations &&
          saved.grossMonthlyIncome &&
          saved.ratioPercent ? (
            <dl>
              <dt>Reviewed monthly debt obligations</dt>
              <dd>{exactMoney(saved.monthlyDebtObligations, currency)}</dd>
              <dt>Confirmed gross monthly income</dt>
              <dd>{exactMoney(saved.grossMonthlyIncome, currency)}</dd>
              <dt>Monthly debt-to-income ratio</dt>
              <dd>{saved.ratioPercent}%</dd>
            </dl>
          ) : (
            <Alert
              type="info"
              title="More information is needed"
              description={
                <ul>
                  {saved.issues.map((issue) => (
                    <li key={issue}>{debtToIncomeIssues[issue]}</li>
                  ))}
                </ul>
              }
            />
          )}
          <p>
            Monthly basis · Saved {saved.recordedAt} · Rule {saved.ruleVersion}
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
