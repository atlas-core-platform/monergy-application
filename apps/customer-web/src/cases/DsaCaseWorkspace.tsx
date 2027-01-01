import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Form,
  Input,
  List,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useWorkspaceSession } from '../access/workspaceSession';
import {
  caseItem,
  casePage,
  displayDate,
  operationId,
  prospectItem,
  prospectPage,
} from './caseModels';
import type { AssistanceCase, DsaProspect } from './caseModels';

const { Paragraph, Text, Title } = Typography;

export default function DsaCaseWorkspace() {
  const { api, session, authorization } = useWorkspaceSession();
  const [items, setItems] = useState<AssistanceCase[]>([]);
  const [prospects, setProspects] = useState<DsaProspect[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [uploadCaseId, setUploadCaseId] = useState('');
  const [candidate, setCandidate] = useState<File | null>(null);
  const dsa = authorization?.area === 'dsa' ? authorization : null;

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (!api || !session || !dsa) return;
      setLoading(true);
      setNotice('');
      try {
        const [value, prospectValue] = await Promise.all([
          api.case<unknown>('work', 'GET', undefined, signal),
          api.case<unknown>('prospects', 'GET', undefined, signal),
        ]);
        setItems(casePage(value, session.tenantId, session.actorId));
        setProspects(prospectPage(prospectValue, session.tenantId, session.actorId));
      } catch {
        if (!signal?.aborted)
          setNotice('The assistance queue could not be verified. Refresh before trying again.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api, dsa, session],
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

  if (!dsa || !api || !session) return null;
  const caseApi = api;

  async function accept(item: AssistanceCase) {
    if (busy || item.state !== 'Submitted') return;
    setBusy(item.caseId);
    setNotice('');
    try {
      const received = await caseApi.case<unknown>(
        encodeURIComponent(item.caseId) + '/accept',
        'POST',
        {
          operationId: operationId(),
          expectedVersion: item.version,
        },
      );
      const accepted = caseItem(received);
      setItems((previous) =>
        previous.map((value) => (value.caseId === accepted.caseId ? accepted : value)),
      );
      setNotice('The assistance case is now assigned to you.');
    } catch {
      setNotice(
        'The case was not accepted. It may have changed or been accepted by another Case Manager. Refresh the queue.',
      );
    } finally {
      setBusy(null);
    }
  }

  async function createProspect(values: {
    displayName: string;
    contactEmail: string;
    contactPurposeAcknowledged: boolean;
  }) {
    if (busy) return;
    setBusy('prospect');
    setNotice('');
    try {
      const received = await caseApi.case<unknown>('prospects', 'POST', {
        operationId: operationId(),
        displayName: values.displayName.trim(),
        contactEmail: values.contactEmail.trim(),
        contactPurposeAcknowledged: values.contactPurposeAcknowledged,
      });
      const created = prospectItem(received);
      setProspects((previous) => [created, ...previous]);
      setNotice(
        'Prospect recorded. An Organization Administrator must invite the person and complete the governed Customer owner link.',
      );
    } catch {
      setNotice(
        'The prospect was not recorded. The email may already exist, or your DSA authority may have changed. Refresh before retrying.',
      );
    } finally {
      setBusy(null);
    }
  }

  async function uploadDocument() {
    if (busy || !candidate || !uploadCaseId) return;
    const selected = items.find(
      (item) => item.caseId === uploadCaseId && item.state === 'Accepted' && item.assignedToMe,
    );
    if (!selected || candidate.size < 1 || candidate.size > 1_048_576) return;
    setBusy('upload');
    setNotice('');
    try {
      const contentBase64 = await base64(candidate);
      const receipt = await caseApi.product<unknown>(
        `v1/dsa-document-delegations/${encodeURIComponent(selected.caseId)}/evidence`,
        'POST',
        {
          operationId: operationId(),
          originalFileName: candidate.name,
          contentType: contentType(candidate),
          contentBase64,
        },
      );
      uploadReceipt(receipt, selected);
      setCandidate(null);
      setUploadCaseId('');
      setNotice(
        'The Customer document was security-scanned and uploaded for this assigned case. Processing has not started.',
      );
    } catch {
      setNotice(
        'The document upload was denied or could not be confirmed. Ask the Customer to verify the current case permission, then retry with the same selected file.',
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl p-6" aria-labelledby="dsa-case-title">
      <Title level={2} id="dsa-case-title">
        Cases
      </Title>
      <Paragraph>
        Review submitted assistance cases and accept one when you are ready to take responsibility
        for it.
      </Paragraph>
      <Alert
        type="info"
        showIcon
        title="Customer information stays protected"
        description="Accepting a case does not give you access to the customer's financial information or documents."
      />
      <Card className="mt-4" title="Prospective Customers">
        <Alert
          className="mb-4"
          type="info"
          showIcon
          title="Record contact intent only"
          description="This does not create credentials, prove email ownership, accept agreements, grant Consent, or expose Customer documents. An Organization Administrator completes invitation and Customer owner linking."
        />
        <Form
          layout="vertical"
          onFinish={(values) => {
            void createProspect(
              values as {
                displayName: string;
                contactEmail: string;
                contactPurposeAcknowledged: boolean;
              },
            );
          }}
        >
          <Form.Item
            name="displayName"
            label="Customer name"
            rules={[{ required: true }, { max: 120 }]}
          >
            <Input autoComplete="off" />
          </Form.Item>
          <Form.Item
            name="contactEmail"
            label="Contact email"
            rules={[{ required: true }, { type: 'email' }, { max: 320 }]}
          >
            <Input type="email" autoComplete="off" />
          </Form.Item>
          <Form.Item
            name="contactPurposeAcknowledged"
            valuePropName="checked"
            rules={[
              {
                validator: (_, value) =>
                  value
                    ? Promise.resolve()
                    : Promise.reject(new Error('Confirm the contact purpose.')),
              },
            ]}
          >
            <Checkbox>
              I confirm this person asked to be contacted about Monergy onboarding.
            </Checkbox>
          </Form.Item>
          <Button
            type="primary"
            htmlType="submit"
            loading={busy === 'prospect'}
            disabled={busy !== null}
          >
            Record prospect
          </Button>
        </Form>
        <List
          className="mt-4"
          dataSource={prospects}
          locale={{ emptyText: 'No prospective Customers recorded by you.' }}
          renderItem={(item) => (
            <List.Item>
              <List.Item.Meta
                title={
                  <Space>
                    <Text strong>{item.displayName}</Text>
                    <Tag>{item.state}</Tag>
                  </Space>
                }
                description={
                  <>
                    <span>{item.contactEmail}</span>
                    <br />
                    <Text type="secondary">
                      Recorded {displayDate(item.createdAt)} ·{' '}
                      {item.state === 'Active'
                        ? 'Customer confirmed this handoff. No financial access is granted.'
                        : item.bindingPending
                          ? 'Awaiting Customer confirmation and verification.'
                          : 'Awaiting administrator binding and Customer confirmation.'}
                    </Text>
                  </>
                }
              />
            </List.Item>
          )}
        />
      </Card>
      <Card
        className="mt-4"
        title="Cases waiting for you"
        extra={
          <Button
            onClick={() => {
              void refresh();
            }}
            disabled={loading || busy !== null}
          >
            Refresh
          </Button>
        }
      >
        {notice && (
          <Alert
            className="mb-4"
            showIcon
            type={
              notice.startsWith('The assistance case is') || notice.startsWith('Prospect recorded')
                ? 'success'
                : 'warning'
            }
            title={notice}
          />
        )}
        {loading ? (
          <Spin aria-label="Loading assistance queue" />
        ) : items.length === 0 ? (
          <Empty description="There are no Customer-submitted assistance cases available to you yet.">
            <Text type="secondary">
              A Customer must finish onboarding and submit an assistance request before you can
              accept a case. Creating a user or assigning a DSA role does not create a case or grant
              access to financial information.
            </Text>
          </Empty>
        ) : (
          <List
            dataSource={items}
            renderItem={(item) => (
              <List.Item
                actions={
                  item.state === 'Submitted'
                    ? [
                        <Button
                          key="accept"
                          type="primary"
                          loading={busy === item.caseId}
                          disabled={busy !== null}
                          onClick={() => {
                            void accept(item);
                          }}
                        >
                          Accept case
                        </Button>,
                      ]
                    : []
                }
              >
                <List.Item.Meta
                  title={
                    <Space>
                      <Text strong>{item.requestType}</Text>
                      <Tag color={item.state === 'Accepted' ? 'success' : 'processing'}>
                        {item.assignedToMe ? 'Assigned to you' : item.state}
                      </Tag>
                    </Space>
                  }
                  description={`Submitted ${displayDate(item.createdAt)}`}
                />
              </List.Item>
            )}
          />
        )}
      </Card>
      <Card className="mt-4" title="Permissioned Customer document upload">
        <Alert
          className="mb-4"
          type="info"
          showIcon
          title="Case-specific Customer permission required"
          description="An accepted case is not permission to upload. The Customer must separately grant a current, case-specific document-submission permission. Upload does not grant document read access or start financial analysis."
        />
        <Space orientation="vertical" className="w-full">
          <Select
            className="w-full"
            aria-label="Assigned case"
            placeholder="Choose an assigned case"
            value={uploadCaseId || undefined}
            onChange={setUploadCaseId}
            options={items
              .filter((item) => item.state === 'Accepted' && item.assignedToMe)
              .map((item) => ({
                value: item.caseId,
                label: `${item.requestType} · ${item.caseId}`,
              }))}
          />
          <Upload
            beforeUpload={(file) => {
              setCandidate(file);
              return false;
            }}
            maxCount={1}
            onRemove={() => {
              setCandidate(null);
            }}
            accept=".pdf,.png,.jpg,.jpeg,.txt,.csv,.xlsx"
          >
            <Button disabled={busy !== null}>Choose document</Button>
          </Upload>
          <Button
            type="primary"
            loading={busy === 'upload'}
            disabled={busy !== null || !candidate || !uploadCaseId}
            onClick={() => {
              void uploadDocument();
            }}
          >
            Upload for Customer
          </Button>
        </Space>
      </Card>
    </main>
  );
}

function contentType(file: File): string {
  if (file.type) return file.type;
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv')) return 'text/csv';
  if (name.endsWith('.txt')) return 'text/plain';
  if (name.endsWith('.xlsx'))
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  throw new Error('DOCUMENT_TYPE_UNSUPPORTED');
}
async function base64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function uploadReceipt(value: unknown, item: AssistanceCase) {
  if (!value || typeof value !== 'object') throw new Error('UPLOAD_RECEIPT_INVALID');
  const result = value as Record<string, unknown>;
  if (
    result.caseId !== item.caseId ||
    result.customerId !== item.customerId ||
    typeof result.documentId !== 'string' ||
    typeof result.documentVersionId !== 'string' ||
    result.processingStatus !== 'Not started'
  )
    throw new Error('UPLOAD_RECEIPT_INVALID');
}
