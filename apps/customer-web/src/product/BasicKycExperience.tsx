import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Checkbox, Input, Space, Tag } from 'antd';
import { useWorkspaceSession } from '../access/workspaceSession';
import type { AccessApi } from '../access/accessApi';
import { listVault } from './documentVaultApi';
import type { VaultPage } from './documentVaultApi';
import { kycStates, validKycCase, validKycView } from './basicKycApi';
import type { KycCase, KycChange, KycEvidence, KycView } from './basicKycApi';
import './product.css';

export default function BasicKycExperience() {
  const { api, session, authorization } = useWorkspaceSession();
  const customer = authorization?.area === 'product' ? authorization.context.customerId : '';
  if (!api || !session)
    return <Alert type="warning" title="Connect to your workspace to open Basic KYC." />;
  const review = window.location.pathname === '/kyc/reviews';
  if (!review && !customer)
    return <Alert type="warning" title="Open your own customer workspace for Basic KYC." />;
  return (
    <KycWorkflow
      key={[
        session.tenantId,
        session.actorId,
        session.authenticationContextId,
        String(session.subjectVersion),
        customer,
        String(review),
      ].join(':')}
      api={api}
      tenant={session.tenantId}
      actor={session.actorId}
      customer={customer}
      review={review}
    />
  );
}
export function KycWorkflow({
  api,
  tenant,
  actor,
  customer,
  review,
}: {
  api: AccessApi;
  tenant: string;
  actor: string;
  customer: string;
  review: boolean;
}) {
  const [view, setView] = useState<KycView | null>(null);
  const [queue, setQueue] = useState<KycCase[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [vault, setVault] = useState<VaultPage | null>(null);
  const [selected, setSelected] = useState<KycEvidence[]>([]);
  const [reviewer, setReviewer] = useState('');
  const [consent, setConsent] = useState(false);
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<{ path: string; customer: string; change: KycChange } | null>(
    null,
  );
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<KycCase[]>([]);
  const [before, setBefore] = useState<number | null>(null);
  const active = useRef(true);
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pending.current?.abort();
    };
  }, []);
  const begin = useCallback(() => {
    pending.current?.abort();
    const c = new AbortController();
    pending.current = c;
    const n = ++generation.current;
    return {
      signal: c.signal,
      live: () => active.current && n === generation.current && !c.signal.aborted,
    };
  }, []);
  const load = useCallback(
    async (after?: string) => {
      const r = begin();
      setBusy(true);
      setError('');
      setView(null);
      setQueue([]);
      setHistory([]);
      setVault(null);
      setSelected([]);
      setConsent(false);
      setReviewer('');
      setDraft(null);
      setUncertain(false);
      try {
        if (review) {
          const x = await api.basicKyc<{ items: unknown[]; nextAfter: string | null }>(
            'reviews' + (after ? '?after=' + encodeURIComponent(after) : ''),
            'GET',
            undefined,
            r.signal,
          );
          if (
            !Array.isArray(x.items) ||
            x.items.length > 50 ||
            !x.items.every((i) => validKycCase(i, tenant) && i.reviewerId === actor) ||
            (x.nextAfter !== null && typeof x.nextAfter !== 'string')
          )
            throw new Error();
          if (r.live()) {
            setQueue(x.items as KycCase[]);
            setNext(x.nextAfter);
          }
        } else {
          const x = await api.basicKyc<unknown>('me', 'GET', undefined, r.signal);
          if (!validKycView(x, tenant, customer)) throw new Error();
          if (r.live()) setView(x);
        }
      } catch {
        if (r.live())
          setError('KYC could not be confirmed under your current access. Refresh to try again.');
      } finally {
        if (r.live()) setBusy(false);
      }
    },
    [api, tenant, actor, customer, review, begin],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [load]);
  async function documents(after: string | null = null) {
    const r = begin();
    setBusy(true);
    setError('');
    try {
      const page = await listVault(api, 'Identity', '', after, r.signal);
      if (r.live()) setVault(page);
    } catch {
      if (r.live())
        setError(
          'Documents unavailable. Upload and categorize scanned PDF, PNG or JPEG evidence in Documents.',
        );
    } finally {
      if (r.live()) setBusy(false);
    }
  }
  async function historyPage(cursor?: number) {
    const r = begin();
    setBusy(true);
    setError('');
    try {
      const x = await api.basicKyc<{ items: unknown[]; nextBefore: number | null }>(
        'me/history' + (cursor ? '?before=' + String(cursor) : ''),
        'GET',
        undefined,
        r.signal,
      );
      if (
        !Array.isArray(x.items) ||
        x.items.length > 50 ||
        !x.items.every((i) => validKycCase(i, tenant, customer)) ||
        (x.nextBefore !== null && !Number.isSafeInteger(x.nextBefore))
      )
        throw new Error();
      if (r.live()) {
        setHistory(x.items);
        setBefore(x.nextBefore);
      }
    } catch {
      if (r.live()) {
        setHistory([]);
        setError('History could not be confirmed.');
      }
    } finally {
      if (r.live()) setBusy(false);
    }
  }
  function prepare(action: string, row?: KycCase) {
    if (!reason.trim() || busy) return;
    const current = row ?? view?.current;
    setDraft({
      path: review ? 'reviews/' + encodeURIComponent(row?.customerId ?? '') : 'me',
      customer: row?.customerId ?? customer,
      change: {
        operationId: crypto.randomUUID().replaceAll('-', ''),
        expectedVersion: current?.version ?? 0,
        action,
        reviewerId: action === 'SUBMIT' ? reviewer : null,
        policyRevision: action === 'SUBMIT' ? (view?.policy?.revision ?? null) : null,
        consent: action === 'SUBMIT' && consent,
        reason: reason.trim(),
        evidence: action === 'SUBMIT' ? selected : [],
      },
    });
  }
  async function commit() {
    if (!draft || busy) return;
    const frozen = draft;
    const r = begin();
    setBusy(true);
    setError('');
    setHistory([]);
    try {
      const receipt = await api.basicKyc<unknown>(frozen.path, 'POST', frozen.change, r.signal);
      if (
        !validKycCase(receipt, tenant, frozen.customer) ||
        receipt.operationId !== frozen.change.operationId ||
        receipt.version !== frozen.change.expectedVersion + 1 ||
        receipt.recordedBy !== actor
      )
        throw new Error();
      if (r.live()) {
        setDraft(null);
        setReason('');
        await load();
      }
    } catch {
      if (r.live()) {
        setView(null);
        setQueue([]);
        setVault(null);
        setUncertain(true);
        setError(
          'The result is unconfirmed. Retry this exact request or refresh before making another change.',
        );
      }
    } finally {
      if (r.live()) setBusy(false);
    }
  }
  async function download(row: KycCase, item: KycEvidence) {
    const r = begin();
    setBusy(true);
    setError('');
    try {
      const doc = await api.basicKyc<{
        tenantId: string;
        customerId: string;
        documentVersionId: string;
        sha256: string;
        contentType: string;
        contentBase64: string;
      }>(
        'reviews/' +
          encodeURIComponent(row.customerId) +
          '/evidence/' +
          encodeURIComponent(item.documentVersionId),
        'GET',
        undefined,
        r.signal,
      );
      if (
        doc.tenantId !== tenant ||
        doc.customerId !== row.customerId ||
        doc.documentVersionId !== item.documentVersionId ||
        doc.sha256 !== item.sha256 ||
        !['application/pdf', 'image/png', 'image/jpeg'].includes(doc.contentType) ||
        doc.contentBase64.length > 1398104
      )
        throw new Error();
      if (!r.live()) return;
      const blob = new Blob([Uint8Array.from(atob(doc.contentBase64), (c) => c.charCodeAt(0))], {
        type: doc.contentType,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        'kyc-evidence.' +
        (doc.contentType === 'application/pdf'
          ? 'pdf'
          : doc.contentType === 'image/png'
            ? 'png'
            : 'jpg');
      a.click();
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch {
      if (r.live())
        setError(
          'Evidence access is unavailable. Current document permission and customer consent are required; reviewer assignment alone does not grant access.',
        );
    } finally {
      if (r.live()) setBusy(false);
    }
  }
  return (
    <section className="product-page" aria-label="Basic KYC">
      <h1>{review ? 'KYC reviews' : 'Basic KYC'}</h1>
      <p>
        Basic KYC uses a named human reviewer. Manual acceptance is not government, Aadhaar, bank or
        regulated-provider verification.
      </p>
      <Space>
        <Button
          disabled={busy}
          onClick={() => {
            void load();
          }}
        >
          Refresh KYC
        </Button>
        <a href={review ? '/kyc' : '/kyc/reviews'}>{review ? 'My KYC' : 'Assigned KYC reviews'}</a>
        <a href="/profile">My Profile</a>
      </Space>
      {busy && <p role="status">Checking KYC…</p>}
      {error && <Alert type="error" title={error} />}
      {!review && view && (
        <>
          <Tag>{view.current ? kycStates[view.current.state] : 'Not submitted'}</Tag>
          {view.current && (
            <Card title="Latest review">
              <p>{view.current.reason}</p>
              <p>
                Reviewer: {view.current.reviewerName} · Updated {view.current.recordedAt}
              </p>
              <details>
                <summary>Submitted review notice</summary>
                {view.current.notice}
              </details>
              {view.current.evidence.map((e) => (
                <p key={e.documentVersionId}>
                  <a href={'/evidence?version=' + encodeURIComponent(e.documentVersionId)}>
                    {e.fileName}
                  </a>{' '}
                  · {e.purpose === 'IDENTITY' ? 'Identity' : 'Address'} · exact submitted version
                </p>
              ))}
            </Card>
          )}
          {!view.policy ? (
            <Alert
              type="info"
              title="Your organization has not configured Basic KYC. Ask it to publish its review notice and appoint reviewers during onboarding."
            />
          ) : (
            view.current?.state !== 'SUBMITTED' && (
              <Card title="Prepare your submission">
                <p style={{ whiteSpace: 'pre-wrap' }}>{view.policy.notice}</p>
                <label>
                  Reviewer{' '}
                  <select
                    aria-label="KYC reviewer"
                    value={reviewer}
                    disabled={busy || !!draft}
                    onChange={(e) => {
                      setReviewer(e.target.value);
                      setConsent(false);
                    }}
                  >
                    <option value="">Choose a reviewer</option>
                    {view.policy.reviewers
                      .filter((x) => x.actorId !== actor)
                      .map((x) => (
                        <option key={x.actorId} value={x.actorId}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
                <p>
                  Choose up to three scanned identity/address documents. At least one identity
                  document is required. Upload and assign the Identity category in{' '}
                  <a href="/evidence">Documents</a> first.
                </p>
                <Button
                  disabled={busy || !!draft}
                  onClick={() => {
                    void documents();
                  }}
                >
                  Choose identity documents
                </Button>
                {vault?.items
                  .filter(
                    (x) =>
                      ['application/pdf', 'image/png', 'image/jpeg'].includes(x.contentType) &&
                      x.scanStatus === 'VERIFIED_AT_INTAKE',
                  )
                  .map((x) => (
                    <div key={x.documentVersionId}>
                      <Checkbox
                        disabled={
                          busy ||
                          !!draft ||
                          (selected.length >= 3 &&
                            !selected.some((e) => e.documentVersionId === x.documentVersionId))
                        }
                        checked={selected.some((e) => e.documentVersionId === x.documentVersionId)}
                        onChange={(e) => {
                          setSelected(
                            e.target.checked
                              ? [
                                  ...selected,
                                  {
                                    documentVersionId: x.documentVersionId,
                                    purpose: 'IDENTITY',
                                    fileName: x.originalFileName,
                                    sha256: x.contentSha256,
                                  },
                                ]
                              : selected.filter((i) => i.documentVersionId !== x.documentVersionId),
                          );
                          setConsent(false);
                        }}
                      >
                        {x.originalFileName}
                      </Checkbox>
                    </div>
                  ))}
                {vault?.nextCursor && (
                  <Button
                    disabled={busy || !!draft}
                    onClick={() => {
                      void documents(vault.nextCursor);
                    }}
                  >
                    More identity documents
                  </Button>
                )}
                {selected.map((e) => (
                  <p key={e.documentVersionId}>
                    {e.fileName}{' '}
                    <select
                      aria-label={'Purpose for ' + e.fileName}
                      value={e.purpose}
                      disabled={busy || !!draft}
                      onChange={(x) => {
                        setSelected(
                          selected.map((i) =>
                            i.documentVersionId === e.documentVersionId
                              ? {
                                  ...i,
                                  purpose: x.target.value === 'ADDRESS' ? 'ADDRESS' : 'IDENTITY',
                                }
                              : i,
                          ),
                        );
                        setConsent(false);
                      }}
                    >
                      <option value="IDENTITY">Identity</option>
                      <option value="ADDRESS">Address</option>
                    </select>{' '}
                    <Button
                      disabled={busy || !!draft}
                      onClick={() => {
                        setSelected(
                          selected.filter((i) => i.documentVersionId !== e.documentVersionId),
                        );
                        setConsent(false);
                      }}
                    >
                      Remove
                    </Button>
                  </p>
                ))}
                <Checkbox
                  checked={consent}
                  disabled={busy || !!draft}
                  onChange={(e) => {
                    setConsent(e.target.checked);
                  }}
                >
                  I accept this notice and submit these exact evidence versions to the selected
                  reviewer. Document access still requires current sharing permission.
                </Checkbox>
              </Card>
            )
          )}
          <Button
            disabled={busy}
            onClick={() => {
              void historyPage();
            }}
          >
            Review history
          </Button>
          {before && (
            <Button
              disabled={busy}
              onClick={() => {
                void historyPage(before);
              }}
            >
              Older history
            </Button>
          )}
          {history.map((x) => (
            <Card key={x.version} title={kycStates[x.state]}>
              <p>
                {x.recordedAt} · {x.reviewerName}
              </p>
              <p>{x.reason}</p>
              <details>
                <summary>Submitted notice and evidence</summary>
                <p>{x.notice}</p>
                {x.evidence.map((e) => (
                  <p key={e.documentVersionId}>
                    <a href={'/evidence?version=' + encodeURIComponent(e.documentVersionId)}>
                      {e.fileName}
                    </a>{' '}
                    · {e.purpose}
                  </p>
                ))}
              </details>
            </Card>
          ))}
        </>
      )}
      {review &&
        queue.map((row) => (
          <Card key={row.customerId} title={row.customerName}>
            <Tag>{kycStates[row.state]}</Tag>
            <p>Submitted {row.recordedAt}</p>
            <p>{row.reason}</p>
            <details>
              <summary>Accepted review notice</summary>
              {row.notice}
            </details>
            {row.evidence.map((e) => (
              <p key={e.documentVersionId}>
                {e.fileName} · {e.purpose}
                <Button
                  disabled={busy || !!draft}
                  onClick={() => {
                    void download(row, e);
                  }}
                >
                  Download submitted evidence
                </Button>
              </p>
            ))}
            <Space>
              {['ACCEPT', 'REQUEST_CHANGES', 'REJECT'].map((action) => (
                <Button
                  key={action}
                  disabled={busy || !!draft || !reason.trim()}
                  onClick={() => {
                    prepare(action, row);
                  }}
                >
                  {action === 'ACCEPT'
                    ? 'Accept manual review'
                    : action === 'REQUEST_CHANGES'
                      ? 'Request changes'
                      : 'Decline review'}
                </Button>
              ))}
            </Space>
          </Card>
        ))}
      {review && !busy && !error && queue.length === 0 && (
        <p>No pending reviews assigned to you.</p>
      )}
      {review && next && (
        <Button
          disabled={busy || !!draft}
          onClick={() => {
            void load(next);
          }}
        >
          More assigned reviews
        </Button>
      )}
      <label>
        Review or submission note
        <Input.TextArea
          aria-label="KYC note"
          value={reason}
          maxLength={500}
          disabled={busy || !!draft}
          onChange={(e) => {
            setReason(e.target.value);
          }}
        />
      </label>
      {!review && view && (
        <Button
          disabled={
            busy ||
            !!draft ||
            !reason.trim() ||
            (view.current?.state !== 'SUBMITTED' &&
              (!view.policy ||
                !reviewer ||
                !consent ||
                !selected.some((e) => e.purpose === 'IDENTITY')))
          }
          onClick={() => {
            prepare(view.current?.state === 'SUBMITTED' ? 'WITHDRAW' : 'SUBMIT');
          }}
        >
          {view.current?.state === 'SUBMITTED' ? 'Review withdrawal' : 'Review submission'}
        </Button>
      )}
      {draft && (
        <Card title="Confirm KYC action">
          <p>
            {draft.change.action === 'SUBMIT'
              ? 'Submit these documents for manual review'
              : draft.change.action === 'ACCEPT'
                ? 'Confirm you personally reviewed the submitted evidence and accept the manual review'
                : draft.change.action === 'WITHDRAW'
                  ? 'Withdraw this submission and stop pending review'
                  : draft.change.action === 'REQUEST_CHANGES'
                    ? 'Send these correction instructions to the customer'
                    : 'Decline this submission'}
            ?
          </p>
          <p>{draft.change.reason}</p>
          {draft.change.evidence.map((e) => (
            <p key={e.documentVersionId}>
              {e.fileName} · {e.purpose}
            </p>
          ))}
          <Button
            disabled={busy}
            onClick={() => {
              void commit();
            }}
          >
            {uncertain ? 'Retry exact request' : 'Confirm action'}
          </Button>
          {!uncertain && (
            <Button
              disabled={busy}
              onClick={() => {
                setDraft(null);
              }}
            >
              Cancel
            </Button>
          )}
        </Card>
      )}
    </section>
  );
}
