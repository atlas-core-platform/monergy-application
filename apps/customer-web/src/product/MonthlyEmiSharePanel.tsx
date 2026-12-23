import { Alert, Button, Card, Checkbox, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { AccessApi } from '../access/accessApi';
import { getLoanRecords, type ProductLoanRecord } from './productApi';
import {
  calculateMonthlyEmiShare,
  exactMoney,
  getMonthlyEmiShares,
  monthlyEmiShareIssues,
  validMonthlyCashflowPage,
  validMonthlyEmiShare,
  type MonthlyCashflowResult,
  type MonthlyEmiShareResult,
} from './monthlyCashflowApi';
import MonthlyDebtServiceCoveragePanel from './MonthlyDebtServiceCoveragePanel';

const operation = () => crypto.randomUUID().replaceAll('-', '');
interface Request {
  operationId: string;
  monthlyCashflowCalculationId: string;
  loans: { loanRecordId: string; revision: number }[];
  activeLoansComplete: boolean;
}
export default function MonthlyEmiSharePanel({
  api,
  customerId,
  source,
}: {
  api: AccessApi;
  customerId: string;
  source: MonthlyCashflowResult;
}) {
  const [loans, setLoans] = useState<ProductLoanRecord[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [complete, setComplete] = useState(false);
  const [saved, setSaved] = useState<MonthlyEmiShareResult | null>(null);
  const [pending, setPending] = useState<Request | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    void Promise.all([
      loadLoans(api, controller.signal),
      getMonthlyEmiShares(api, controller.signal),
    ])
      .then(([records, history]) => {
        if (
          !validMonthlyCashflowPage(
            history,
            (item) => validMonthlyEmiShare(item, customerId),
            (item) => item.calculationId,
          ) ||
          records.some((x) => x.customerId !== customerId)
        )
          throw new Error('Invalid response');
        const eligible = records.filter(
          (x) =>
            x.lifecycleStatus === 'ACTIVE' &&
            x.currency === source.position.position.currency &&
            x.lifecycleAsOfDate !== null &&
            x.lifecycleAsOfDate <= source.position.position.asOfDate &&
            x.loan.startDate <= source.position.position.asOfDate &&
            x.loan.endDate >= source.position.position.asOfDate &&
            x.loan.balanceAsOfDate <= source.position.position.asOfDate,
        );
        if (active.current) {
          setLoans(eligible);
          setSaved(
            history.items.find(
              (x) => x.sourceMonthlyCashflow.calculationId === source.calculationId,
            ) ?? null,
          );
        }
      })
      .catch(() => {
        if (active.current && !controller.signal.aborted)
          setError(
            'Reviewed active loan records or saved EMI-share history could not be confirmed under your current access.',
          );
      });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [
    api,
    customerId,
    source.calculationId,
    source.position.position.asOfDate,
    source.position.position.currency,
  ]);
  const submit = async () => {
    if (busy || source.state !== 'CALCULATED' || !complete || selected.length === 0) return;
    const request = pending ?? {
      operationId: operation(),
      monthlyCashflowCalculationId: source.calculationId,
      loans: loans
        .filter((x) => selected.includes(key(x)))
        .map((x) => ({ loanRecordId: x.loanRecordId, revision: x.revision })),
      activeLoansComplete: true,
    };
    setPending(request);
    setBusy(true);
    setError('');
    try {
      const value = await calculateMonthlyEmiShare(api, request);
      if (
        !validMonthlyEmiShare(value, customerId) ||
        value.operationId !== request.operationId ||
        value.sourceMonthlyCashflow.calculationId !== source.calculationId
      )
        throw new Error('Invalid confirmation');
      if (active.current) {
        setSaved(value);
        setPending(null);
      }
    } catch {
      if (active.current)
        setError(
          'The saved monthly EMI share was not confirmed. Retry the same request before changing the selection.',
        );
    } finally {
      if (active.current) setBusy(false);
    }
  };
  const currency = source.position.position.currency;
  return (
    <section aria-label="Monthly EMI share">
      <h3>Monthly EMI share</h3>
      <p>
        Compare the exact monthly EMIs from selected reviewed active loan records with this reviewed
        monthly income. Monergy resolves all values from saved records; the browser submits only
        record references.
      </p>
      <p>
        This descriptive rate is not verified debt, an affordability threshold, loan eligibility,
        underwriting, recommendation or advice.
      </p>
      {loans.length === 0 ? (
        <Alert
          type="info"
          title="No reviewed active loan records match this month and currency."
          description="Review loan records before calculating; this does not mean you have no loans."
        />
      ) : (
        <>
          {loans.map((loan) => (
            <Card key={key(loan)} size="small" style={{ marginBlock: 8 }}>
              <Checkbox
                disabled={Boolean(pending)}
                checked={selected.includes(key(loan))}
                onChange={(event) => {
                  setSelected((items) =>
                    event.target.checked
                      ? [...items, key(loan)]
                      : items.filter((x) => x !== key(loan)),
                  );
                  setComplete(false);
                }}
              >
                {loan.loan.name} · {loan.loan.lender} · EMI {currency} {loan.loan.emi.toFixed(2)} ·
                version {loan.revision}
              </Checkbox>
            </Card>
          ))}
          <Checkbox
            disabled={Boolean(pending)}
            checked={complete}
            onChange={(event) => {
              setComplete(event.target.checked);
            }}
          >
            I reviewed my loan records and selected every active loan EMI for this month and
            currency.
          </Checkbox>
        </>
      )}
      <div>
        <Button
          type="primary"
          loading={busy}
          disabled={
            source.state !== 'CALCULATED' ||
            loans.length === 0 ||
            selected.length === 0 ||
            !complete
          }
          onClick={() => {
            void submit();
          }}
        >
          {pending ? 'Retry EMI-share confirmation' : 'Calculate and save monthly EMI share'}
        </Button>
      </div>
      {error && <Alert type="error" title={error} />}{' '}
      {saved && (
        <Card size="small" style={{ marginBlock: 12 }}>
          <Tag>Customer-reviewed inputs</Tag>
          {saved.state === 'CALCULATED' &&
          saved.monthlyIncome &&
          saved.monthlyEmi &&
          saved.ratePercent ? (
            <>
              <dl>
                <dt>Reviewed monthly income</dt>
                <dd>{exactMoney(saved.monthlyIncome, currency)}</dd>
                <dt>Selected monthly EMIs</dt>
                <dd>{exactMoney(saved.monthlyEmi, currency)}</dd>
                <dt>Monthly EMI share</dt>
                <dd>{saved.ratePercent}%</dd>
              </dl>
              <p>Rate = selected reviewed active loan EMIs ÷ reviewed monthly income × 100.</p>
            </>
          ) : (
            <Alert
              type="info"
              title="More information is needed"
              description={
                <ul>
                  {saved.issues.map((issue) => (
                    <li key={issue}>{monthlyEmiShareIssues[issue]}</li>
                  ))}
                </ul>
              }
            />
          )}
          <p>
            {saved.sourceLoans.length} exact loan record version
            {saved.sourceLoans.length === 1 ? '' : 's'} · Month end{' '}
            {saved.sourceMonthlyCashflow.position.position.asOfDate} · Saved {saved.recordedAt}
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
      {saved && (
        <MonthlyDebtServiceCoveragePanel
          api={api}
          customerId={customerId}
          cashflow={source}
          emiShare={saved}
        />
      )}
    </section>
  );
}
const key = (loan: ProductLoanRecord) => loan.loanRecordId + '|' + String(loan.revision);
async function loadLoans(api: AccessApi, signal: AbortSignal) {
  const all: ProductLoanRecord[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const value = await getLoanRecords(api, signal, after);
    if (
      !Array.isArray(value.items) ||
      value.items.length > 200 ||
      (value.hasMore && value.items.length !== 200)
    )
      throw new Error('Invalid loan page');
    all.push(...value.items);
    if (!value.hasMore) return all;
    after = value.items.at(-1)?.loanRecordId;
    if (!after) throw new Error('Missing cursor');
  }
  throw new Error('Too many loan records');
}
