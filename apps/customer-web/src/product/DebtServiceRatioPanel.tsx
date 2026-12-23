import { Alert, Button, Card, Checkbox, Tag } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AccessApi } from '../access/accessApi';
import {
  calculateDebtServiceRatio,
  debtServiceRatioIssues,
  exactMoney,
  getDebtServiceRatios,
  validDebtServiceRatio,
  validMonthlyCashflowPage,
  type DebtServiceRatioResult,
  type MonthlyCashflowResult,
} from './monthlyCashflowApi';
import DebtToIncomePanel from './DebtToIncomePanel';

const operation = () => crypto.randomUUID().replaceAll('-', '');
export default function DebtServiceRatioPanel({
  api,
  customerId,
  source,
}: {
  api: AccessApi;
  customerId: string;
  source: MonthlyCashflowResult;
}) {
  const expenses = useMemo(
    () =>
      source.position.position.lines.filter(
        (line) => line.side === 'EXPENSE' && line.amount !== null,
      ),
    [source],
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [complete, setComplete] = useState(false);
  const [saved, setSaved] = useState<DebtServiceRatioResult | null>(null);
  const [pending, setPending] = useState<{
    operationId: string;
    monthlyCashflowCalculationId: string;
    debtPaymentLineIds: string[];
    debtPaymentsComplete: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    void getDebtServiceRatios(api, controller.signal)
      .then((page) => {
        if (
          !validMonthlyCashflowPage(
            page,
            (x) => validDebtServiceRatio(x, customerId),
            (x) => x.calculationId,
          )
        )
          throw new Error('Invalid history');
        const latest = page.items.find(
          (x) => x.sourceCalculation.calculationId === source.calculationId,
        );
        if (active.current && latest) setSaved(latest);
      })
      .catch(() => {
        if (active.current && !controller.signal.aborted)
          setError('Saved ratio history could not be confirmed under your current access.');
      });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [api, customerId, source.calculationId]);
  const submit = async () => {
    if (
      busy ||
      (pending === null && (!complete || selected.length === 0)) ||
      source.state !== 'CALCULATED'
    )
      return;
    const request = pending ?? {
      operationId: operation(),
      monthlyCashflowCalculationId: source.calculationId,
      debtPaymentLineIds: selected,
      debtPaymentsComplete: complete,
    };
    setPending(request);
    setBusy(true);
    setError('');
    try {
      const value = await calculateDebtServiceRatio(api, request);
      if (
        !validDebtServiceRatio(value, customerId) ||
        value.operationId !== request.operationId ||
        value.sourceCalculation.calculationId !== source.calculationId ||
        JSON.stringify(value.debtPaymentLineIds) !== JSON.stringify(request.debtPaymentLineIds)
      )
        throw new Error('Invalid confirmation');
      if (active.current) {
        setSaved(value);
        setPending(null);
      }
    } catch {
      if (active.current)
        setError(
          'The saved ratio was not confirmed. Retry the same request before creating another calculation.',
        );
    } finally {
      if (active.current) setBusy(false);
    }
  };
  return (
    <section aria-label="Monthly debt-service ratio">
      <h3>Monthly debt-service ratio</h3>
      <p>
        Select only monthly loan, credit-card or other debt payments from this exact reviewed month.
        This ratio uses income received, not verified gross income, and is not lender DTI/FOIR,
        underwriting, eligibility or advice.
      </p>
      {source.state !== 'CALCULATED' && (
        <Alert
          type="info"
          title="Complete the monthly cash-flow review before calculating this ratio."
        />
      )}
      {expenses.map((line) => (
        <Checkbox
          key={line.lineId}
          checked={selected.includes(line.lineId)}
          disabled={busy || pending !== null || source.state !== 'CALCULATED'}
          onChange={(event) => {
            setSelected((current) =>
              event.target.checked
                ? [...current, line.lineId]
                : current.filter((id) => id !== line.lineId),
            );
            setComplete(false);
          }}
        >
          {line.name} ·{' '}
          {line.amount === null ? 'Value missing' : exactMoney(line.amount, line.currency)}
        </Checkbox>
      ))}
      {expenses.length === 0 && <p>No reviewed expense lines are available to select.</p>}
      <div>
        <Checkbox
          checked={complete}
          disabled={busy || pending !== null || source.state !== 'CALCULATED'}
          onChange={(event) => {
            setComplete(event.target.checked);
          }}
        >
          I reviewed this month and selected every monthly debt payment.
        </Checkbox>
      </div>
      <Button
        type="primary"
        loading={busy}
        disabled={
          source.state !== 'CALCULATED' ||
          (pending === null && (!complete || selected.length === 0))
        }
        onClick={() => {
          void submit();
        }}
      >
        {pending ? 'Retry ratio confirmation' : 'Calculate and save ratio'}
      </Button>
      {error && <Alert type="error" title={error} />}
      {saved && (
        <Card size="small" style={{ marginBlock: 12 }}>
          <Tag>Customer-reviewed inputs</Tag>
          {saved.state === 'CALCULATED' &&
          saved.monthlyIncome &&
          saved.monthlyDebtPayments &&
          saved.ratioPercent ? (
            <dl>
              <dt>Reviewed monthly income</dt>
              <dd>{exactMoney(saved.monthlyIncome, source.position.position.currency)}</dd>
              <dt>Selected monthly debt payments</dt>
              <dd>{exactMoney(saved.monthlyDebtPayments, source.position.position.currency)}</dd>
              <dt>Monthly debt-service ratio</dt>
              <dd>{saved.ratioPercent}%</dd>
            </dl>
          ) : (
            <Alert
              type="info"
              title="More information is needed"
              description={
                <ul>
                  {saved.issues.map((issue) => (
                    <li key={issue}>{debtServiceRatioIssues[issue]}</li>
                  ))}
                </ul>
              }
            />
          )}
          <p>
            Saved {saved.recordedAt} · Rule {saved.ruleVersion}
          </p>
          <details>
            <summary>Calculation details</summary>
            <p>{saved.numericSemantics}</p>
            <p>
              Rule: {saved.ruleId} · Definition: {saved.definitionHash}
            </p>
            <p>Calculation: {saved.calculationId}</p>
          </details>
          {saved.state === 'CALCULATED' && (
            <DebtToIncomePanel api={api} customerId={customerId} source={saved} />
          )}
        </Card>
      )}
    </section>
  );
}
