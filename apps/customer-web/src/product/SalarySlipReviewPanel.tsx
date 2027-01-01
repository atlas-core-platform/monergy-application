import { useState } from 'react';
import type { AccessApi } from '../access/accessApi';
import {
  addProcessingFactsToFinancialProfile,
  type ProductFinancialPromotionResult,
  type SalarySlipReviewCandidate,
} from './productApi';

const currencies = ['INR', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'AED'];

function decimalDigits(value: string): boolean {
  if (!value.length) return false;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

export function SalarySlipReviewPanel({
  api,
  jobId,
  candidates,
  onConfirmed,
}: {
  api: AccessApi;
  jobId: string;
  candidates: SalarySlipReviewCandidate[];
  onConfirmed: (result: ProductFinancialPromotionResult) => void;
}) {
  return (
    <section className="product-facts" aria-label="Salary slip review">
      <h2>Review salary slip</h2>
      {candidates.map((candidate) => (
        <SalaryReviewItem
          key={candidate.sourceFactId}
          api={api}
          jobId={jobId}
          candidate={candidate}
          onConfirmed={onConfirmed}
        />
      ))}
    </section>
  );
}

function SalaryReviewItem({
  api,
  jobId,
  candidate,
  onConfirmed,
}: {
  api: AccessApi;
  jobId: string;
  candidate: SalarySlipReviewCandidate;
  onConfirmed: (result: ProductFinancialPromotionResult) => void;
}) {
  const [amount, setAmount] = useState(String(candidate.extractedAmount));
  const [currency, setCurrency] = useState(candidate.suggestedCurrency ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const numericAmount = Number(amount);
  const amountParts = amount.split('.');
  const validAmount =
    amountParts.length <= 2 &&
    amountParts.every(decimalDigits) &&
    (amountParts.length === 1 || (amountParts[1]?.length ?? 0) <= 2) &&
    Number.isFinite(numericAmount) &&
    numericAmount <= 1e12;
  const submit = async () => {
    if (!confirmed || !validAmount || !currencies.includes(currency) || state === 'busy') return;
    setState('busy');
    try {
      const result = await addProcessingFactsToFinancialProfile(
        api,
        jobId,
        crypto.randomUUID().replaceAll('-', ''),
        [candidate.sourceFactId],
        undefined,
        undefined,
        [
          {
            sourceFactId: candidate.sourceFactId,
            currency,
            amount: numericAmount,
            confirmed: true,
          },
        ],
      );
      onConfirmed(result);
      setState('done');
    } catch {
      setState('error');
    }
  };
  const disabled = state === 'busy' || state === 'done';
  return (
    <fieldset disabled={disabled}>
      <legend>Net pay</legend>
      <p>Source: {candidate.sourceLocation}</p>
      <p>
        OCR confidence: {Math.round(candidate.confidence * 100)}%. Review against the original
        document.
      </p>
      <p>
        Payroll period: {candidate.periodStart} to {candidate.periodEnd}
      </p>
      <p>
        {candidate.dateBasis === 'PAYMENT_DATE'
          ? 'Document payment date'
          : 'Reporting effective date (payroll period end, not a payment date)'}
        : {candidate.effectiveDate}
      </p>
      {!candidate.paymentDate && <p>Actual payment date is unknown.</p>}
      <p>Currency evidence: {candidate.currencyBasis.toLowerCase().replaceAll('_', ' ')}.</p>
      {candidate.currencyBasis !== 'DOCUMENT_CODE' && candidate.currencyBasis !== 'SYMBOL' && (
        <p>Confirm the currency from the document before adding this information.</p>
      )}
      <label>
        Net pay amount
        <input
          inputMode="decimal"
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            setConfirmed(false);
          }}
        />
      </label>
      <label>
        Currency
        <select
          value={currency}
          onChange={(event) => {
            setCurrency(event.target.value);
            setConfirmed(false);
          }}
        >
          <option value="">Select currency</option>
          {currencies.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => {
            setConfirmed(event.target.checked);
          }}
        />
        I have checked the amount, currency and reporting period against my document.
      </label>
      <button
        type="button"
        disabled={!confirmed || !validAmount || !currencies.includes(currency) || disabled}
        onClick={() => {
          void submit();
        }}
      >
        Confirm and add to Financial information
      </button>
      {state === 'done' && <p role="status">Salary information added.</p>}
      {state === 'error' && (
        <p role="alert">The update was not confirmed. Refresh and review before retrying.</p>
      )}
    </fieldset>
  );
}
