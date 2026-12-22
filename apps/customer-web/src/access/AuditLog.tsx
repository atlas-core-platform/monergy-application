import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { AccessApi } from './accessApi';
import { AccessApiError, displayError } from './accessApi';
export interface AuditEntry {
  tenantId: string;
  evidenceId: string;
  requestId: string | null;
  phase: string;
  actorId: string | null;
  actorType: string;
  customerId: string | null;
  action: string;
  source: string;
  resourceType: string;
  resourceId: string | null;
  documentId: string | null;
  occurredAt: string;
  recordedAt: string;
  outcome: string;
  reason: string;
  correlationId: string | null;
  sourceContractId: string | null;
  ipAddress: string | null;
  device: string | null;
}
export interface AuditPage {
  tenantId: string;
  items: AuditEntry[];
  nextCursor: string | null;
  matching: number;
  coverage: string;
}
export interface SignInSecuritySummary {
  tenantId: string;
  observedAt: string;
  windowStartedAt: string;
  windowMinutes: number;
  failedAttempts: number;
  reviewThreshold: number;
  state: 'NO_CURRENT_SIGNAL' | 'REVIEW_NEEDED';
}
export interface OperationalOutcomeSummary {
  tenantId: string;
  observedAt: string;
  windowStartedAt: string;
  windowMinutes: number;
  unconfirmedOutcomes: number;
  reviewThreshold: number;
  state: 'NO_CURRENT_SIGNAL' | 'REVIEW_NEEDED';
}
import {
  actions,
  outcomes,
  label,
  validAuditEntry,
  validAuditPage,
  validOperationalOutcomeSummary,
  validSignInSecuritySummary,
} from './auditLogApi';
const date = (x: string) => Number.isFinite(Date.parse(x));
const localInput = (x: string) => {
  const value = new Date(x);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
function invalid(): never {
  throw new AccessApiError(503, 'AUDIT_RESULT_INVALID');
}
export function AuditLog({
  api,
  tenantId,
  actorId,
}: {
  api: AccessApi;
  tenantId: string;
  actorId: string;
}) {
  return <AuditLogView key={tenantId + ':' + actorId} api={api} tenantId={tenantId} />;
}
function AuditLogView({ api, tenantId }: { api: AccessApi; tenantId: string }) {
  const [search, setSearch] = useState('');
  const [actor, setActor] = useState('');
  const [customer, setCustomer] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [action, setAction] = useState('all');
  const [outcome, setOutcome] = useState('all');
  const [query, setQuery] = useState('');
  const [after, setAfter] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<AuditPage | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<AuditEntry | null>(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [review, setReview] = useState(false);
  const [signIns, setSignIns] = useState<SignInSecuritySummary | null>(null);
  const [signInError, setSignInError] = useState('');
  const [operations, setOperations] = useState<OperationalOutcomeSummary | null>(null);
  const [operationError, setOperationError] = useState('');
  const suffix = query + (after ? (query ? '&' : '?') + 'after=' + encodeURIComponent(after) : '');
  useEffect(() => {
    const controller = new AbortController();
    void api
      .owner<SignInSecuritySummary>(
        'audit',
        'local/v1/administration/audit-log/sign-in-attention',
        controller.signal,
      )
      .then((r) => {
        controller.signal.throwIfAborted();
        if (!validSignInSecuritySummary(r, tenantId)) invalid();
        setSignInError('');
        setSignIns(r);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setSignIns(null);
          setSignInError(displayError(e));
        }
      });
    return () => {
      controller.abort();
    };
  }, [api, tenantId, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    void api
      .owner<OperationalOutcomeSummary>(
        'audit',
        'local/v1/administration/audit-log/operational-attention',
        controller.signal,
      )
      .then((r) => {
        controller.signal.throwIfAborted();
        if (!validOperationalOutcomeSummary(r, tenantId)) invalid();
        setOperationError('');
        setOperations(r);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setOperations(null);
          setOperationError(displayError(e));
        }
      });
    return () => {
      controller.abort();
    };
  }, [api, tenantId, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    void api
      .owner<AuditPage>('audit', 'local/v1/administration/audit-log' + suffix, controller.signal)
      .then((p) => {
        controller.signal.throwIfAborted();
        if (!validAuditPage(p, tenantId)) invalid();
        setPage(p);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setPage(null);
          setError(displayError(e));
        }
      });
    return () => {
      controller.abort();
    };
  }, [api, tenantId, suffix, refresh]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    void api
      .owner<AuditEntry>(
        'audit',
        'local/v1/administration/audit-log/' + encodeURIComponent(selected),
        controller.signal,
      )
      .then((r) => {
        controller.signal.throwIfAborted();
        if (!validAuditEntry(r, tenantId) || r.evidenceId !== selected) invalid();
        setDetail(r);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(displayError(e));
      });
    return () => {
      controller.abort();
    };
  }, [api, tenantId, selected]);
  function load() {
    setReview(false);
    setError('');
    setSelected(null);
    setDetail(null);
    setPage(null);
    setAfter(null);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (action !== 'all') params.set('action', action);
    if (outcome !== 'all') params.set('outcome', outcome);
    if (actor.trim()) params.set('actorId', actor.trim());
    if (customer.trim()) params.set('customerId', customer.trim());
    if (from) params.set('from', new Date(from).toISOString());
    if (to) params.set('to', new Date(to).toISOString());
    setQuery(params.size ? '?' + params.toString() : '');
    setRefresh((n) => n + 1);
  }
  function reviewFailedSignIns() {
    if (!signIns) return;
    setSearch('');
    setActor('');
    setCustomer('');
    setAction('LOGIN');
    setOutcome('HTTP_FAILED');
    setFrom(localInput(signIns.windowStartedAt));
    setTo(localInput(signIns.observedAt));
    setReview(false);
    setError('');
    setSelected(null);
    setDetail(null);
    setPage(null);
    setAfter(null);
    const params = new URLSearchParams({
      action: 'LOGIN',
      outcome: 'HTTP_FAILED',
      from: new Date(signIns.windowStartedAt).toISOString(),
      to: new Date(signIns.observedAt).toISOString(),
    });
    setQuery('?' + params.toString());
  }
  function reviewUnconfirmedOutcomes() {
    if (!operations) return;
    setSearch('');
    setActor('');
    setCustomer('');
    setAction('all');
    setOutcome('UNKNOWN');
    setFrom(localInput(operations.windowStartedAt));
    setTo(localInput(operations.observedAt));
    setReview(false);
    setError('');
    setSelected(null);
    setDetail(null);
    setPage(null);
    setAfter(null);
    const params = new URLSearchParams({
      outcome: 'UNKNOWN',
      from: new Date(operations.windowStartedAt).toISOString(),
      to: new Date(operations.observedAt).toISOString(),
    });
    setQuery('?' + params.toString());
  }
  const exportRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      exportRequest.current?.abort();
    };
  }, [suffix, api]);
  async function download() {
    exportRequest.current?.abort();
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setError('');
    try {
      const result = await api.owner<{
        schemaVersion: string;
        exportedAt: string;
        scope: string;
        page: AuditPage;
      }>('audit', 'local/v1/administration/audit-log/export' + suffix, controller.signal);
      controller.signal.throwIfAborted();
      if (
        Object.keys(result).some(
          (k) => !['schemaVersion', 'exportedAt', 'scope', 'page'].includes(k),
        ) ||
        typeof result.scope !== 'string' ||
        result.scope.length > 512 ||
        result.schemaVersion !== '1.0' ||
        !date(result.exportedAt) ||
        !validAuditPage(result.page, tenantId)
      )
        invalid();
      const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'monergy-audit-page.json';
      link.click();
      URL.revokeObjectURL(url);
      setReview(false);
    } catch (e) {
      if (!controller.signal.aborted) setError(displayError(e));
    } finally {
      if (!controller.signal.aborted) setExporting(false);
    }
  }
  return (
    <section className="access-page" aria-labelledby="audit-log-title">
      <h1 id="audit-log-title">Audit Log</h1>
      <p>
        Review sensitive product activity recorded for your organization. This view contains
        activity details, not documents or financial values.
      </p>
      <Alert
        type="info"
        title="Read outcomes precisely"
        description="A submitted activity may still be processing. Search for the task to compare the requested action with its recorded started, completed or failed result. An activity without a recorded result remains unresolved. Older unavailable details are shown as Unrecorded; IP and device collection is disabled."
      />
      {signInError && (
        <Alert type="error" title="Sign-in monitoring unavailable" description={signInError} />
      )}
      {signIns && (
        <Alert
          type={signIns.state === 'REVIEW_NEEDED' ? 'warning' : 'info'}
          title={
            signIns.state === 'REVIEW_NEEDED'
              ? 'Sign-in review needed'
              : 'No current sign-in review signal'
          }
          description={`${String(signIns.failedAttempts)} failed sign-in ${signIns.failedAttempts === 1 ? 'attempt' : 'attempts'} recorded in the last ${String(signIns.windowMinutes)} minutes. This organization-wide signal does not identify a person, device or network address.`}
          action={<Button onClick={reviewFailedSignIns}>Review failed sign-ins</Button>}
        />
      )}
      {operationError && (
        <Alert
          type="error"
          title="Operational outcome monitoring unavailable"
          description={operationError}
        />
      )}
      {operations && (
        <Alert
          type={operations.state === 'REVIEW_NEEDED' ? 'warning' : 'info'}
          title={
            operations.state === 'REVIEW_NEEDED'
              ? 'Outcome confirmation review needed'
              : 'No current outcome confirmation signal'
          }
          description={`${String(operations.unconfirmedOutcomes)} product ${operations.unconfirmedOutcomes === 1 ? 'request has' : 'requests have'} an unconfirmed owner outcome in the last ${String(operations.windowMinutes)} minutes. Unconfirmed does not mean failed or succeeded; review the exact evidence before taking action.`}
          action={<Button onClick={reviewUnconfirmedOutcomes}>Review unconfirmed outcomes</Button>}
        />
      )}
      {error && <Alert type="error" title={error} />}
      <Space wrap>
        <Input
          aria-label="Audit search"
          placeholder="Evidence, request, resource or source reference"
          maxLength={128}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        <Input
          aria-label="User reference"
          value={actor}
          onChange={(e) => {
            setActor(e.target.value);
          }}
        />
        <Input
          aria-label="Customer reference"
          value={customer}
          onChange={(e) => {
            setCustomer(e.target.value);
          }}
        />
        <Select
          aria-label="Activity filter"
          value={action}
          options={['all', ...actions].map((value) => ({
            value,
            label: value === 'all' ? 'All activity' : label(value),
          }))}
          onChange={setAction}
        />
        <Select
          aria-label="Outcome filter"
          value={outcome}
          options={['all', ...outcomes].map((value) => ({
            value,
            label: value === 'all' ? 'All outcomes' : label(value),
          }))}
          onChange={setOutcome}
        />
        <label>
          From
          <Input
            aria-label="Audit from"
            type="datetime-local"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
          />
        </label>
        <label>
          To
          <Input
            aria-label="Audit to"
            type="datetime-local"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
          />
        </label>
        <Button disabled={exporting} onClick={load}>
          Search and refresh
        </Button>
      </Space>
      {page && (
        <>
          <p>
            {page.matching} matching records. Each page contains at most 50 records. Audit reads and
            exports are themselves recorded.
          </p>
          <p>{page.coverage}</p>
        </>
      )}
      <Table<AuditEntry>
        rowKey="evidenceId"
        pagination={false}
        dataSource={page?.items ?? []}
        loading={!page && !error}
        locale={{ emptyText: <Empty description="No audit records match this view" /> }}
        columns={[
          {
            title: 'Activity',
            key: 'action',
            render: (_, r) => (
              <>
                {label(r.action)}
                {r.phase === 'DOMAIN' && <p>{label(r.reason)}</p>}
                <p>{r.source}</p>
              </>
            ),
          },
          {
            title: 'User',
            key: 'actor',
            render: (_, r) =>
              r.actorId ??
              (r.actorType === 'UNAUTHENTICATED' ? 'Unauthenticated attempt' : 'Unrecorded'),
          },
          { title: 'Customer', key: 'customer', render: (_, r) => r.customerId ?? 'Unrecorded' },
          { title: 'Outcome', key: 'outcome', render: (_, r) => <Tag>{label(r.outcome)}</Tag> },
          {
            title: 'Occurred',
            key: 'at',
            render: (_, r) => new Date(r.occurredAt).toLocaleString(),
          },
          {
            title: 'Actions',
            key: 'details',
            render: (_, r) => (
              <Button
                aria-label={'Inspect audit ' + r.evidenceId}
                onClick={() => {
                  setDetail(null);
                  setSelected(r.evidenceId);
                }}
              >
                Inspect
              </Button>
            ),
          },
        ]}
      />
      <Space>
        <Button
          disabled={!after || exporting}
          onClick={() => {
            setPage(null);
            setError('');
            setAfter(null);
          }}
        >
          First audit page
        </Button>
        <Button
          disabled={!page?.nextCursor || exporting}
          onClick={() => {
            setPage(null);
            setError('');
            setAfter(page?.nextCursor ?? null);
          }}
        >
          Next audit records
        </Button>
        <Button
          disabled={!page || exporting}
          onClick={() => {
            setReview(true);
          }}
        >
          Export filtered page
        </Button>
      </Space>
      <Modal
        title="Export audit metadata"
        open={review}
        onCancel={() => {
          if (!exporting) setReview(false);
        }}
        onOk={() => {
          void download();
        }}
        okText="Download filtered page"
        confirmLoading={exporting}
      >
        <p>
          This exports a fresh authorized page of at most 50 records using the current filters and
          cursor. It is not an export of the whole ledger. Continue with the returned nextCursor for
          later pages. The export is audited.
        </p>
      </Modal>
      <Drawer
        title="Audit evidence"
        open={selected !== null}
        onClose={() => {
          setSelected(null);
          setDetail(null);
        }}
        size={680}
      >
        {detail && (
          <Descriptions
            column={1}
            items={(
              [
                'evidenceId',
                'requestId',
                'phase',
                'actorId',
                'actorType',
                'customerId',
                'action',
                'source',
                'resourceType',
                'resourceId',
                'documentId',
                'occurredAt',
                'recordedAt',
                'outcome',
                'reason',
                'correlationId',
                'sourceContractId',
                'ipAddress',
                'device',
              ] as const
            ).map((key) => ({
              key,
              label: key.replace(/([a-z])([A-Z])/g, '$1 $2'),
              children: detail[key] ?? 'Unrecorded',
            }))}
          />
        )}
      </Drawer>
    </section>
  );
}
