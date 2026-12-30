import {
  Alert,
  Button,
  Card,
  Empty,
  List,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { ProspectHandoffPanel } from './ProspectHandoffPanel';
import { useWorkspaceSession } from '../access/workspaceSession';
import { caseHistory, caseItem, casePage, displayDate, operationId } from './caseModels';
import type { AssistanceCase, AssistanceCaseEvent } from './caseModels';

const { Paragraph, Text, Title } = Typography;

export default function CustomerAssistanceCases() {
  const { api, session, authorization } = useWorkspaceSession();
  const [items, setItems] = useState<AssistanceCase[]>([]);
  const [events, setEvents] = useState<AssistanceCaseEvent[]>([]);
  const [historyCase, setHistoryCase] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [delegations, setDelegations] = useState<Record<string, DelegationView>>({});
  const [validityDays, setValidityDays] = useState(30);
  const customer = authorization?.area === 'product' ? authorization.context : null;

  const refresh = useCallback(
    async (signal?: AbortSignal, clearNotice = true) => {
      if (!api || !session || !customer) return;
      setLoading(true);
      if (clearNotice) setNotice('');
      try {
        const value = await api.case<unknown>('me', 'GET', undefined, signal);
        const cases = casePage(value, session.tenantId, session.actorId);
        setItems(cases);
        const accepted = cases.filter((item) => item.state === 'Accepted');
        const resolved = await Promise.all(
          accepted.map(
            async (item) =>
              [
                item.caseId,
                delegation(
                  await api.product<unknown>(
                    `v1/dsa-document-delegations/${encodeURIComponent(item.caseId)}`,
                  ),
                  item,
                ),
              ] as const,
          ),
        );
        setDelegations(Object.fromEntries(resolved));
      } catch {
        if (!signal?.aborted)
          setNotice('Your assistance cases could not be verified. Refresh before trying again.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api, customer, session],
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => refresh(controller.signal))
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [refresh]);

  if (!customer || !api || !session) return null;
  const caseApi = api;
  const active = items.length > 0;

  async function createCase() {
    if (busy || active) return;
    setBusy(true);
    setNotice('');
    try {
      const received = await caseApi.case<unknown>('me', 'POST', { operationId: operationId() });
      const created = caseItem(received);
      setItems((previous) => [
        created,
        ...previous.filter((item) => item.caseId !== created.caseId),
      ]);
      setNotice('Your assistance case was submitted to the DSA / Case Manager queue.');
    } catch {
      setNotice('The case was not confirmed. Refresh your case list before trying again.');
    } finally {
      setBusy(false);
    }
  }

  async function openHistory(item: AssistanceCase) {
    setHistoryCase(item.caseId);
    setEvents([]);
    try {
      const value = await caseApi.case<unknown>(
        'me/' + encodeURIComponent(item.caseId) + '/history',
      );
      setEvents(caseHistory(value, item.caseId));
    } catch {
      setNotice('The case history could not be verified.');
      setHistoryCase(null);
    }
  }

  async function grant(item: AssistanceCase) {
    const current = delegations[item.caseId];
    if (busy || !current || current.status === 'Granted') return;
    setBusy(true);
    setNotice('');
    try {
      await caseApi.product(
        `v1/dsa-document-delegations/${encodeURIComponent(item.caseId)}`,
        'POST',
        {
          operationId: operationId(),
          expectedVersion: current.consentVersion,
          expiresAt: new Date(Date.now() + validityDays * 86_400_000).toISOString(),
        },
      );
      setNotice(
        'Document submission permission was recorded for the assigned DSA and this case only.',
      );
      await refresh(undefined, false);
    } catch {
      setNotice('The permission was not confirmed. Refresh before trying again.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(item: AssistanceCase) {
    const current = delegations[item.caseId];
    if (busy || !current?.grantId || current.status !== 'Granted') return;
    setBusy(true);
    setNotice('');
    try {
      await caseApi.product(
        `v1/dsa-document-delegations/${encodeURIComponent(item.caseId)}/grants/${encodeURIComponent(current.grantId)}`,
        'DELETE',
        { operationId: operationId(), expectedVersion: current.consentVersion },
      );
      setNotice('Document submission permission was revoked.');
      await refresh(undefined, false);
    } catch {
      setNotice('The revocation outcome could not be confirmed. Refresh before trying again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl p-6" aria-labelledby="assistance-cases-title">
      <Title level={2} id="assistance-cases-title">
        Assistance cases
      </Title>
      <ProspectHandoffPanel api={api} />
      <Paragraph>
        Ask an eligible DSA / Case Manager in your organization to accept a bounded assistance case.
      </Paragraph>
      <Alert
        type="info"
        showIcon
        title="Your financial information stays protected"
        description="Submitting or accepting a case does not share documents or financial information, create consent, make an assignment, or authorize a lender decision."
      />
      <Card
        className="mt-4"
        title="Your cases"
        extra={
          <Button
            type="primary"
            loading={busy}
            disabled={busy || active}
            onClick={() => {
              void createCase();
            }}
          >
            Request assistance
          </Button>
        }
      >
        {notice && (
          <Alert
            className="mb-4"
            showIcon
            type={notice.startsWith('Your assistance') ? 'success' : 'warning'}
            title={notice}
          />
        )}
        {loading ? (
          <Spin aria-label="Loading assistance cases" />
        ) : items.length === 0 ? (
          <Empty description="No assistance case has been submitted." />
        ) : (
          <List
            dataSource={items}
            renderItem={(item) => (
              <List.Item
                actions={[
                  <Button
                    key="history"
                    type="link"
                    onClick={() => {
                      void openHistory(item);
                    }}
                  >
                    View history
                  </Button>,
                  ...(item.state === 'Accepted' && delegations[item.caseId]?.status === 'Granted'
                    ? [
                        <Button
                          key="revoke"
                          danger
                          disabled={busy}
                          onClick={() => {
                            void revoke(item);
                          }}
                        >
                          Revoke DSA upload
                        </Button>,
                      ]
                    : item.state === 'Accepted'
                      ? [
                          <Button
                            key="grant"
                            type="primary"
                            disabled={busy || !delegations[item.caseId]}
                            onClick={() => {
                              void grant(item);
                            }}
                          >
                            Allow DSA upload
                          </Button>,
                        ]
                      : []),
                ]}
              >
                <List.Item.Meta
                  title={
                    <Space>
                      <Text strong>{item.requestType}</Text>
                      <Tag color={item.state === 'Accepted' ? 'success' : 'processing'}>
                        {item.state}
                      </Tag>
                    </Space>
                  }
                  description={
                    <>
                      <span>
                        Submitted {displayDate(item.createdAt)} · Reference {item.caseId} ·{' '}
                        {item.dataDurability}
                      </span>
                      {item.state === 'Accepted' && (
                        <>
                          <br />
                          <Text type="secondary">
                            DSA document submission:{' '}
                            {delegations[item.caseId]?.status ?? 'Checking…'}
                          </Text>
                        </>
                      )}
                    </>
                  }
                />
              </List.Item>
            )}
          />
        )}
        {items.some(
          (item) => item.state === 'Accepted' && delegations[item.caseId]?.status !== 'Granted',
        ) && (
          <Space className="mt-4">
            <Text>Permission validity</Text>
            <Select
              aria-label="Permission validity"
              value={validityDays}
              onChange={setValidityDays}
              options={[
                { value: 7, label: '7 days' },
                { value: 30, label: '30 days' },
                { value: 90, label: '90 days' },
              ]}
            />
          </Space>
        )}
        <Alert
          className="mt-4"
          type="info"
          showIcon
          title="Bounded document submission only"
          description="This permission applies only to the assigned DSA, this case and document upload. It does not allow the DSA to read your documents, financial profile, analysis or unrelated records."
        />
      </Card>
      <Modal
        open={historyCase !== null}
        title="Case history"
        footer={
          <Button
            onClick={() => {
              setHistoryCase(null);
            }}
          >
            Close
          </Button>
        }
        onCancel={() => {
          setHistoryCase(null);
        }}
      >
        {events.length === 0 ? (
          <Spin aria-label="Loading case history" />
        ) : (
          <List
            dataSource={events}
            renderItem={(event) => (
              <List.Item>
                <Space orientation="vertical" size={0}>
                  <Text strong>{event.action}</Text>
                  <Text type="secondary">{displayDate(event.occurredAt)}</Text>
                </Space>
              </List.Item>
            )}
          />
        )}
      </Modal>
    </main>
  );
}

interface DelegationView {
  tenantId: string;
  caseId: string;
  customerId: string;
  dsaActorId: string;
  status: 'NotGranted' | 'Granted' | 'Revoked' | 'Expired';
  consentVersion: number;
  grantId: string | null;
  expiresAt: string | null;
}
function delegation(value: unknown, item: AssistanceCase): DelegationView {
  if (!value || typeof value !== 'object') throw new Error('DELEGATION_RESPONSE_INVALID');
  const result = value as Partial<DelegationView>;
  if (
    result.caseId !== item.caseId ||
    result.customerId !== item.customerId ||
    result.dsaActorId !== item.assignedActorId ||
    !['NotGranted', 'Granted', 'Revoked', 'Expired'].includes(String(result.status)) ||
    !Number.isSafeInteger(result.consentVersion) ||
    Number(result.consentVersion) < 1 ||
    !(result.grantId === null || typeof result.grantId === 'string') ||
    !(
      result.expiresAt === null ||
      (typeof result.expiresAt === 'string' && Number.isFinite(Date.parse(result.expiresAt)))
    )
  )
    throw new Error('DELEGATION_RESPONSE_INVALID');
  return result as DelegationView;
}
