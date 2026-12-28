import { containDialogTab } from '@monergy/ui-foundation';
import { WorkspaceIcon } from '@monergy/ui-foundation';
import {
  Alert,
  Button,
  Collapse,
  Drawer,
  Input,
  Form,
  Popconfirm,
  Select,
  Progress,
  Space,
  Steps,
  Table,
  Tag,
} from 'antd';
import { useEffect, useRef, useState } from 'react';

import { AccessChangeReview } from './AccessChangeReview';
import { AccessApiError, displayError } from './accessApi';
import type {
  AccessApi,
  AccessRecord,
  ImportError,
  ImportPreview,
  ImportResult,
} from './accessApi';

interface Props {
  api: AccessApi;
  single?: boolean;
  importId: string | null;
  onClose: () => void;
  onChanged: (message: string) => void;
  onExpired: (failure: unknown) => void;
}
interface InvitationStatus {
  actorId: string;
  email: string;
  state: string;
  issuedAt: string | null;
  consumedAt: string | null;
  expiresAt?: string | null;
}
interface InvitationStatusResponse {
  tenantId: string;
  items: InvitationStatus[];
  deliveryEnabled?: boolean;
}
interface InvitationCancelResult {
  actorId: string;
  state: 'Cancelled' | 'NotCancelled';
}
interface InvitationDeliveryResult {
  actorId: string;
  state: string;
}
interface LocalWelcomeResult {
  actorId: string;
  email: string;
  organizationCode: string;
  welcomePath: string;
  expiresAt: string;
}
const template = 'email,role_code,group_codes\nperson@example.test,,\n';

export function ImportDrawer({
  api,
  importId,
  single = false,
  onClose,
  onChanged,
  onExpired,
}: Props) {
  const [open, setOpen] = useState(true);
  const [userForm] = Form.useForm<{ email?: string; role?: string; groups?: string[] }>();
  const [choices, setChoices] = useState<{ roles: AccessRecord[]; groups: AccessRecord[] } | null>(
    null,
  );
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [invitations, setInvitations] = useState<InvitationStatus[] | null>(null);
  const [invitationError, setInvitationError] = useState('');
  const [invitationNotice, setInvitationNotice] = useState('');
  const [invitationBusy, setInvitationBusy] = useState(false);
  const [invitationDeliveryEnabled, setInvitationDeliveryEnabled] = useState(false);
  const [invitationRequestedActors, setInvitationRequestedActors] = useState<Set<string>>(
    new Set(),
  );
  const [invitationActionActor, setInvitationActionActor] = useState<string | null>(null);
  const invitationActionInFlight = useRef(false);
  const loadInvitationStatus = async () => {
    const response = await api.owner<InvitationStatusResponse>(
      'identity',
      'local/v1/administration/persona-invitations',
    );
    setInvitations(response.items);
    setInvitationDeliveryEnabled(response.deliveryEnabled === true);
    setInvitationRequestedActors(new Set());
  };
  const sendInvitation = async (item: InvitationStatus) => {
    if (invitationActionInFlight.current) return;
    invitationActionInFlight.current = true;
    setInvitationActionActor(item.actorId);
    setInvitationError('');
    setInvitationNotice('');
    try {
      const outcome = await api.sendPersonaInvitation<InvitationDeliveryResult>(item.actorId);
      if (outcome.actorId !== item.actorId || outcome.state !== 'Accepted')
        throw new AccessApiError(503, 'INVITATION_DELIVERY_RESPONSE_INVALID');
      setInvitationRequestedActors((current) => new Set(current).add(item.actorId));
      setInvitationNotice(
        `Invitation delivery was requested for ${item.email}. Refresh status after the recipient delivery completes.`,
      );
    } catch (failure) {
      setInvitationError(
        'Invitation delivery could not be requested. Refresh status before trying again.',
      );
      if (failure instanceof AccessApiError && [401, 403].includes(failure.status))
        onExpired(failure);
    } finally {
      invitationActionInFlight.current = false;
      setInvitationActionActor(null);
    }
  };
  const openLocalWelcome = async (item: InvitationStatus) => {
    if (invitationActionInFlight.current) return;
    invitationActionInFlight.current = true;
    setInvitationActionActor(item.actorId);
    setInvitationError('');
    setInvitationNotice('');
    try {
      const receipt = await api.createLocalWelcome<LocalWelcomeResult>(item.actorId);
      if (
        receipt.actorId !== item.actorId ||
        receipt.email !== item.email ||
        !receipt.welcomePath.startsWith('/welcome#')
      )
        throw new AccessApiError(503, 'WELCOME_LINK_RESPONSE_INVALID');
      const context =
        '&organization=' +
        encodeURIComponent(receipt.organizationCode) +
        '&email=' +
        encodeURIComponent(receipt.email);
      window.location.assign(receipt.welcomePath + context);
    } catch (failure) {
      setInvitationError(
        'The protected LOCAL welcome link could not be created. Refresh status before trying again.',
      );
      if (failure instanceof AccessApiError && [401, 403].includes(failure.status))
        onExpired(failure);
    } finally {
      invitationActionInFlight.current = false;
      setInvitationActionActor(null);
    }
  };
  const readInvitationStatus = async () => {
    setInvitationBusy(true);
    setInvitationError('');
    setInvitationNotice('');
    try {
      await loadInvitationStatus();
    } catch (failure) {
      setInvitations(null);
      setInvitationError(
        'Invitation status could not be verified. Retry when the identity service is available.',
      );
      if (failure instanceof AccessApiError && [401, 403].includes(failure.status))
        onExpired(failure);
    } finally {
      setInvitationBusy(false);
    }
  };
  const cancelInvitation = async (item: InvitationStatus) => {
    if (invitationActionInFlight.current) return;
    invitationActionInFlight.current = true;
    setInvitationActionActor(item.actorId);
    setInvitationError('');
    setInvitationNotice('');
    try {
      const outcome = await api.cancelPersonaInvitation<InvitationCancelResult>(item.actorId);
      if (
        outcome.actorId !== item.actorId ||
        !['Cancelled', 'NotCancelled'].includes(outcome.state)
      )
        throw new AccessApiError(503, 'INVITATION_CANCEL_RESPONSE_INVALID');
      const cancelled = outcome.state === 'Cancelled';
      if (cancelled) {
        setInvitations(
          (current) =>
            current?.map((candidate) =>
              candidate.actorId === item.actorId ? { ...candidate, state: 'Cancelled' } : candidate,
            ) ?? current,
        );
        setInvitationNotice(
          `Credential invitation for ${item.email} was cancelled. Organization membership and assigned access remain active.`,
        );
      }
      try {
        await loadInvitationStatus();
        if (!cancelled)
          setInvitationNotice(
            `The credential invitation for ${item.email} was no longer pending. Current status was refreshed.`,
          );
      } catch (refreshFailure) {
        setInvitationError(
          cancelled
            ? 'The credential invitation was cancelled, but its current status could not be refreshed.'
            : 'Cancellation was not confirmed because the invitation was no longer pending, and its current status could not be refreshed.',
        );
        if (refreshFailure instanceof AccessApiError && [401, 403].includes(refreshFailure.status))
          onExpired(refreshFailure);
      }
    } catch (failure) {
      setInvitationError(
        'The credential invitation could not be cancelled. Refresh status before trying again.',
      );
      if (failure instanceof AccessApiError && [401, 403].includes(failure.status))
        onExpired(failure);
    } finally {
      invitationActionInFlight.current = false;
      setInvitationActionActor(null);
    }
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState<'start' | 'retry' | 'cancel' | null>(null);
  const [operationId, setOperationId] = useState(importId ?? '');
  const input = useRef<HTMLInputElement>(null);
  const report = (failure: unknown) => {
    setError(displayError(failure));
    if (failure instanceof AccessApiError && (failure.status === 401 || failure.status === 403))
      onExpired(failure);
  };
  useEffect(() => {
    if (!importId) return;
    const controller = new AbortController();
    void api
      .request<ImportResult>(
        'administration/imports/' + encodeURIComponent(importId),
        'GET',
        undefined,
        controller.signal,
      )
      .then(setResult)
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            failure instanceof AccessApiError && failure.status === 404
              ? 'The service confirms this onboarding request was not staged. Close this review and start a new request.'
              : displayError(failure),
          );
          if (
            failure instanceof AccessApiError &&
            (failure.status === 401 || failure.status === 403)
          )
            onExpired(failure);
        }
      });
    return () => {
      controller.abort();
    };
  }, [api, importId, onExpired]);
  useEffect(() => {
    if (!single) return;
    const abort = new AbortController();
    void Promise.all([api.all('roles', abort.signal), api.all('groups', abort.signal)])
      .then(([roles, groups]) => {
        if (!abort.signal.aborted) setChoices({ roles, groups });
      })
      .catch((failure: unknown) => {
        if (!abort.signal.aborted) {
          setError(displayError(failure));
          onExpired(failure);
        }
      });
    return () => {
      abort.abort();
    };
  }, [api, single, onExpired]);
  const changeCsv = (value: string) => {
    setCsv(value);
    setPreview(null);
    setOperationId('');
    setError('');
  };
  const selectFile = async (file: File) => {
    if (busy || result || operationId) return;
    if (file.size > 240_000) {
      setError('Choose a CSV smaller than 240 KB.');
      return;
    }
    setBusy(true);
    try {
      changeCsv(await file.text());
      setFileName(file.name);
    } catch {
      setError('This file could not be read. Choose it again.');
    } finally {
      setBusy(false);
    }
  };
  const validate = async () => {
    if (single) {
      try {
        await userForm.validateFields();
      } catch {
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      const checked = await api.request<ImportPreview>('administration/imports/preview', 'POST', {
        csv,
      });
      setPreview(checked);
      if (single && checked.valid) setConfirm('start');
    } catch (failure) {
      report(failure);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    if (!operationId) return;
    setBusy(true);
    setError('');
    try {
      setResult(
        await api.request<ImportResult>(
          'administration/imports/' + encodeURIComponent(operationId),
        ),
      );
    } catch (failure) {
      if (failure instanceof AccessApiError && failure.status === 404 && !importId) {
        setOperationId('');
        setPreview(null);
        setError(
          'The service confirms this import was not staged. Validate your file again against the current policy.',
        );
      } else report(failure);
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    if (!confirm) return;
    setBusy(true);
    setError('');
    let stagedConfirmed = Boolean(result);
    try {
      let id = operationId;
      let expectedPolicyVersion: number;
      if (confirm === 'start' && !preview?.valid) return;
      if (confirm === 'start' && preview?.valid) {
        id ||= crypto.randomUUID();
        setOperationId(id);
        const staged = await api.request<ImportResult>(
          'administration/imports/' + encodeURIComponent(id) + '/commit',
          'POST',
          { expectedPolicyVersion: preview.policyVersion, csv, contentHash: preview.contentHash },
        );
        setResult(staged);
        stagedConfirmed = true;
        if (staged.status === 'Activated' || staged.status === 'Cancelled') {
          onChanged(
            staged.status === 'Activated'
              ? 'Person access was activated.'
              : 'Onboarding was cancelled.',
          );
          return;
        }
        expectedPolicyVersion = staged.policyVersion;
      } else {
        const current = await api.list('members');
        expectedPolicyVersion = current.policyVersion;
      }
      if (!id) return;
      const next = await api.request<ImportResult>(
        'administration/imports/' +
          encodeURIComponent(id) +
          (confirm === 'cancel' ? '/cancel' : '/process'),
        'POST',
        { expectedPolicyVersion },
      );
      setResult(next);
      if (next.status === 'Activated')
        onChanged(
          single
            ? 'The person was created and their access was activated.'
            : `${String(next.rowCount)} people were onboarded together.`,
        );
      else if (next.status === 'Cancelled')
        onChanged('The pending import was cancelled. No access was activated by it.');
    } catch (failure) {
      if (
        !stagedConfirmed &&
        failure instanceof AccessApiError &&
        (failure.code === 'POLICY_VERSION_CONFLICT' || failure.code === 'IMPORT_VALIDATION_FAILED')
      ) {
        setOperationId('');
        setPreview(null);
      }
      report(failure);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([template], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'monergy-people-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  };
  const verified = result?.identities.filter((identity) => identity.actorId !== null).length ?? 0;
  const invitationRows =
    result?.identities.flatMap((identity) => {
      if (!identity.actorId) return [];
      const current = invitations?.find((item) => item.actorId === identity.actorId);
      return [
        current ?? {
          actorId: identity.actorId,
          email: identity.normalizedEmail,
          state: 'Not sent',
          issuedAt: null,
          consumedAt: null,
        },
      ];
    }) ?? [];
  const failedInvitationDeliveries = invitationRows.filter(
    (invitation) => invitation.state === 'Delivery failed',
  ).length;
  const terminal = result?.status === 'Activated' || result?.status === 'Cancelled';
  const confirmationLabel =
    confirm === 'cancel'
      ? 'Cancel onboarding'
      : confirm === 'retry'
        ? 'Retry onboarding'
        : single
          ? 'Create person'
          : 'Onboard people';
  const preparationLabel = single
    ? 'Review person'
    : preview?.valid
      ? 'Confirm onboarding'
      : 'Validate entire file';
  return (
    <>
      <Drawer
        onKeyDown={(event) => {
          containDialogTab(event);
          // Details remain mounted to preserve the draft; their popup portals must
          // not consume Escape while the review is the active surface.
          if (event.key === 'Escape' && confirm && !busy) {
            event.stopPropagation();
            setOpen(false);
          }
        }}
        title={
          confirm
            ? confirm === 'cancel'
              ? 'Cancel onboarding?'
              : confirm === 'retry'
                ? 'Review retry'
                : single
                  ? 'Review new person'
                  : 'Review onboarding'
            : importId
              ? 'Onboarding details'
              : single
                ? 'Create person'
                : 'Import people'
        }
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        afterOpenChange={(visible) => {
          if (!visible) onClose();
        }}
        size={single ? 480 : 650}
        mask={{ closable: !busy }}
        keyboard={!busy && !confirm}
        destroyOnHidden
        footer={
          <div className="access-drawer-footer">
            <Button
              onClick={() => {
                setOpen(false);
              }}
              disabled={busy}
            >
              Close
            </Button>
            <Space>
              {confirm ? (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setConfirm(null);
                    }}
                  >
                    Back
                  </Button>
                  <Button
                    key="confirm-onboarding"
                    type="primary"
                    aria-label={confirmationLabel}
                    aria-busy={busy}
                    disabled={busy}
                    danger={confirm === 'cancel'}
                    loading={busy}
                    onClick={() => {
                      void run();
                    }}
                  >
                    {confirmationLabel}
                  </Button>
                </>
              ) : (
                <>
                  {operationId && (
                    <Button
                      onClick={() => {
                        void refresh();
                      }}
                      disabled={busy}
                    >
                      Check status
                    </Button>
                  )}
                  {!result && (
                    <Button
                      key="prepare-onboarding"
                      type="primary"
                      aria-label={preparationLabel}
                      aria-busy={busy}
                      disabled={!csv || busy || Boolean(operationId) || (single && !choices)}
                      loading={busy}
                      onClick={() => {
                        if (preview?.valid) setConfirm('start');
                        else void validate();
                      }}
                    >
                      {preparationLabel}
                    </Button>
                  )}
                  {result && !terminal && (
                    <>
                      <Button
                        danger
                        disabled={busy}
                        onClick={() => {
                          setConfirm('cancel');
                        }}
                      >
                        Cancel import
                      </Button>
                      <Button
                        type="primary"
                        loading={busy}
                        onClick={() => {
                          setConfirm('retry');
                        }}
                      >
                        Review and retry
                      </Button>
                    </>
                  )}
                </>
              )}
            </Space>
          </div>
        }
      >
        <Steps
          className="access-import-steps"
          size="small"
          current={result?.status === 'Activated' ? 2 : preview?.valid || result ? 1 : 0}
          items={[
            { title: single ? 'Person details' : 'Choose file' },
            { title: 'Review & create' },
            { title: 'Complete' },
          ]}
        />
        {error && <Alert type="error" showIcon title={error} className="access-notice" />}
        {confirm && (
          <section aria-label="Review onboarding">
            <p>
              {confirm === 'cancel'
                ? 'No access will be activated by this request. Any identities already created remain available for future onboarding.'
                : confirm === 'retry'
                  ? 'Existing identity confirmations will be reused. Current role permissions and your authority are checked again before access is activated.'
                  : 'Check the details before continuing. Access is activated only after identity verification succeeds.'}
            </p>
            {single && confirm === 'start' ? (
              <AccessChangeReview
                proposed={[
                  { label: 'Email', value: String(userForm.getFieldValue('email') ?? '') },
                  {
                    label: 'Business role',
                    value:
                      choices?.roles.find((role) => role.code === userForm.getFieldValue('role'))
                        ?.label ?? 'None — no business permissions',
                  },
                  {
                    label: 'Teams',
                    value: (userForm.getFieldValue('groups') as string[] | undefined)?.length
                      ? (userForm.getFieldValue('groups') as string[])
                          .map(
                            (code) =>
                              choices?.groups.find((group) => group.code === code)?.label ?? code,
                          )
                          .join(', ')
                      : 'None',
                  },
                  { label: 'Organization Administrator', value: 'No' },
                ]}
              />
            ) : confirm === 'start' ? (
              <>
                <p>{preview?.rowCount} people will be onboarded with the roles and teams below.</p>
                <pre className="access-csv-review">{csv}</pre>
              </>
            ) : null}
            {confirm === 'start' && (
              <p className="access-form-hint">
                This creates organization membership and assigned access. It does not send an
                invitation or configure a password or sign-in method.
              </p>
            )}
          </section>
        )}
        <div hidden={confirm !== null}>
          {!result ? (
            <>
              {single ? (
                <>
                  <p className="access-drawer-intro">
                    Create one person and choose their access. A business role is optional; teams
                    only organize people.
                  </p>
                  <Form
                    form={userForm}
                    layout="vertical"
                    disabled={busy || Boolean(operationId) || !choices}
                    onValuesChange={() => {
                      const values = userForm.getFieldsValue();
                      const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
                      changeCsv(
                        'email,role_code,group_codes\n' +
                          [
                            values.email?.trim() ?? '',
                            values.role ?? '',
                            (values.groups ?? []).join('|'),
                          ]
                            .map(quote)
                            .join(',') +
                          '\n',
                      );
                    }}
                  >
                    <Form.Item
                      name="email"
                      label="Email address"
                      rules={[
                        { required: true, message: 'Enter an email address.' },
                        { type: 'email', message: 'Enter a valid email address.' },
                      ]}
                    >
                      <Input autoComplete="off" placeholder="person@company.com" maxLength={254} />
                    </Form.Item>
                    <Form.Item
                      name="role"
                      label="Business role"
                      extra="Each person can have one business role. Without one, they have no role-based business access."
                    >
                      <Select
                        allowClear
                        showSearch={{ optionFilterProp: 'label' }}
                        loading={!choices}
                        options={choices?.roles.map((role) => ({
                          value: role.code,
                          label: role.label ?? role.code,
                        }))}
                        placeholder="No business role"
                      />
                    </Form.Item>
                    <Form.Item
                      name="groups"
                      label="Teams"
                      extra="Team membership does not grant access permissions."
                    >
                      <Select
                        mode="multiple"
                        showSearch={{ optionFilterProp: 'label' }}
                        options={choices?.groups.map((group) => ({
                          value: group.code,
                          label: group.label ?? group.code,
                        }))}
                        placeholder="Choose teams (optional)"
                      />
                    </Form.Item>
                  </Form>
                </>
              ) : (
                <>
                  <p className="access-drawer-intro">
                    Upload up to 500 people. The entire file must be valid, and every identity must
                    be ready before anyone in the batch gains access.
                  </p>
                  <div
                    className={`access-drop-zone ${dragging ? 'is-dragging' : ''}`}
                    onDragOver={(event) => {
                      event.preventDefault();
                      if (!busy && !operationId) setDragging(true);
                    }}
                    onDragLeave={() => {
                      setDragging(false);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      setDragging(false);
                      const file = event.dataTransfer.files[0];
                      if (file) void selectFile(file);
                    }}
                  >
                    <span className="access-upload-icon">
                      <WorkspaceIcon name="upload" size={29} />
                    </span>
                    <h3>{fileName || 'Drop your CSV here'}</h3>
                    <p>CSV · up to 500 people · maximum 240 KB</p>
                    <Button
                      onClick={() => input.current?.click()}
                      disabled={busy || Boolean(operationId)}
                    >
                      Choose CSV
                    </Button>
                    <input
                      ref={input}
                      type="file"
                      accept=".csv,text/csv"
                      hidden
                      aria-label="Choose CSV file"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void selectFile(file);
                        event.target.value = '';
                      }}
                    />
                  </div>
                  <div className="access-template-row">
                    <span>Start with the right structure.</span>
                    <Button type="link" onClick={downloadTemplate}>
                      Download template
                    </Button>
                  </div>
                  <Collapse
                    ghost
                    items={[
                      {
                        key: 'csv',
                        label: csv ? 'Review or edit the original CSV' : 'Paste CSV instead',
                        children: (
                          <Input.TextArea
                            aria-label="CSV contents"
                            value={csv}
                            onChange={(event) => {
                              changeCsv(event.target.value);
                              setFileName('');
                            }}
                            rows={8}
                            maxLength={240000}
                            disabled={busy || Boolean(operationId)}
                            placeholder={template}
                          />
                        ),
                      },
                      {
                        key: 'rules',
                        label: 'Import guidelines',
                        children: (
                          <ul className="access-guidelines">
                            <li>Use exactly: email, role_code, group_codes.</li>
                            <li>Leave role_code empty for no business access.</li>
                            <li>Use existing role and group codes. Separate group codes with |.</li>
                            <li>Do not include passwords or credentials.</li>
                            <li>Teams organize people; they do not grant access permissions.</li>
                          </ul>
                        ),
                      },
                    ]}
                  />
                </>
              )}
              {preview && (
                <div className="access-validation">
                  <Alert
                    type={preview.valid ? 'success' : 'error'}
                    showIcon
                    title={
                      preview.valid
                        ? single
                          ? 'Person details validated'
                          : `${String(preview.rowCount)} people ready for review`
                        : `${String(preview.errors.length)} issues to resolve`
                    }
                    description={
                      preview.valid
                        ? single
                          ? 'No changes have been made. Review the person’s details before creating their account.'
                          : 'No changes have been made. Review the original CSV, then confirm onboarding.'
                        : 'Correct every issue and validate again. No part of this file will be imported while errors remain.'
                    }
                  />
                  {!preview.valid && (
                    <Table<ImportError>
                      size="small"
                      rowKey={(item) => `${String(item.rowNumber)}:${item.field}:${item.code}`}
                      dataSource={preview.errors}
                      pagination={{ pageSize: 10 }}
                      columns={[
                        { title: 'Row', dataIndex: 'rowNumber' },
                        { title: 'Field', dataIndex: 'field' },
                        {
                          title: 'Issue',
                          dataIndex: 'code',
                          render: (value: string) => value.toLowerCase().replaceAll('_', ' '),
                        },
                      ]}
                    />
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="access-import-result">
              <div
                className={`access-result-symbol ${result.status === 'Activated' ? 'is-complete' : ''}`}
              >
                <WorkspaceIcon name={result.status === 'Activated' ? 'check' : 'users'} size={36} />
              </div>
              <Tag
                color={
                  result.status === 'Activated'
                    ? 'success'
                    : result.status === 'Failed'
                      ? 'error'
                      : 'default'
                }
              >
                {result.status}
              </Tag>
              <h2>
                {result.status === 'Activated'
                  ? single
                    ? 'Person created.'
                    : 'Person access activated.'
                  : result.status === 'Cancelled'
                    ? 'Import cancelled.'
                    : 'Onboarding is not complete.'}
              </h2>
              <p>
                {result.status === 'Activated'
                  ? single
                    ? 'This person’s organization membership and assigned access are active. Check credential status below to see whether account activation is still required.'
                    : 'All people in this batch have organization access. Check credential status below for each person.'
                  : 'This batch has not activated any access. Verified identities are retained for safe recovery.'}
              </p>
              {result.status === 'Activated' && (
                <section aria-label="Credential invitation status">
                  <Button
                    loading={invitationBusy}
                    disabled={invitationActionActor !== null}
                    onClick={() => {
                      void readInvitationStatus();
                    }}
                  >
                    Check invitation status
                  </Button>
                  {invitationNotice && <Alert type="success" showIcon title={invitationNotice} />}
                  {invitationError && <Alert type="warning" showIcon title={invitationError} />}
                  {invitations && (
                    <>
                      {!invitationDeliveryEnabled && (
                        <Alert
                          type="info"
                          showIcon
                          title="Administrator email delivery is not enabled for this profile."
                        />
                      )}
                      {failedInvitationDeliveries > 0 && (
                        <Alert
                          type="warning"
                          showIcon
                          title={`${String(failedInvitationDeliveries)} credential invitation ${failedInvitationDeliveries === 1 ? 'delivery needs' : 'deliveries need'} attention.`}
                          description="Monergy could not confirm recipient delivery before the bounded attempt or expiry limit. Review the address with the person, then use Resend invitation. Organization access is unchanged."
                        />
                      )}
                      <Table<InvitationStatus>
                        size="small"
                        rowKey="actorId"
                        pagination={{ pageSize: 10 }}
                        dataSource={invitationRows}
                        columns={[
                          { title: 'Person', dataIndex: 'email' },
                          { title: 'Credential invitation', dataIndex: 'state' },
                          {
                            title: 'Issued',
                            dataIndex: 'issuedAt',
                            render: (value: string | null) => value ?? 'Not yet delivered',
                          },
                          {
                            title: 'Activated',
                            dataIndex: 'consumedAt',
                            render: (value: string | null) => value ?? 'Not yet',
                          },
                          {
                            title: 'Expires',
                            dataIndex: 'expiresAt',
                            render: (value: string | null | undefined) =>
                              value ? new Date(value).toLocaleString() : 'Not issued',
                          },
                          {
                            title: 'Action',
                            key: 'action',
                            render: (_: unknown, item: InvitationStatus) => {
                              if (invitationRequestedActors.has(item.actorId))
                                return <span className="access-form-hint">Delivery requested</span>;
                              if (
                                item.state === 'Pending' ||
                                (!invitationDeliveryEnabled && item.state === 'Not sent')
                              )
                                return (
                                  <Space wrap>
                                    {!invitationDeliveryEnabled && (
                                      <Button
                                        size="small"
                                        aria-label={`Open protected LOCAL welcome for ${item.email}`}
                                        disabled={invitationBusy || invitationActionActor !== null}
                                        loading={invitationActionActor === item.actorId}
                                        onClick={() => {
                                          void openLocalWelcome(item);
                                        }}
                                      >
                                        Open LOCAL welcome
                                      </Button>
                                    )}
                                    {item.state === 'Pending' && (
                                      <Popconfirm
                                        title="Cancel credential invitation?"
                                        description="This revokes only the pending credential invitation. Organization membership and assigned access remain active."
                                        okText="Cancel invitation"
                                        cancelText="Keep invitation"
                                        okButtonProps={{
                                          danger: true,
                                          loading: invitationActionActor === item.actorId,
                                        }}
                                        onConfirm={() => {
                                          void cancelInvitation(item);
                                        }}
                                      >
                                        <Button
                                          danger
                                          size="small"
                                          aria-label={`Cancel invitation for ${item.email}`}
                                          disabled={
                                            invitationBusy || invitationActionActor !== null
                                          }
                                        >
                                          Cancel invitation
                                        </Button>
                                      </Popconfirm>
                                    )}
                                  </Space>
                                );
                              if (invitationDeliveryEnabled && item.state !== 'Completed') {
                                const first = item.state === 'Not sent';
                                return (
                                  <Popconfirm
                                    title={
                                      first
                                        ? 'Send credential invitation?'
                                        : 'Resend credential invitation?'
                                    }
                                    description="Monergy sends a short-lived verification code to the person’s organization email. No password or signed-in session is created."
                                    okText={first ? 'Send invitation' : 'Resend invitation'}
                                    cancelText="Keep current status"
                                    okButtonProps={{
                                      loading: invitationActionActor === item.actorId,
                                    }}
                                    onConfirm={() => {
                                      void sendInvitation(item);
                                    }}
                                  >
                                    <Button
                                      size="small"
                                      aria-label={`${first ? 'Send' : 'Resend'} invitation to ${item.email}`}
                                      disabled={invitationBusy || invitationActionActor !== null}
                                    >
                                      {first ? 'Send invitation' : 'Resend invitation'}
                                    </Button>
                                  </Popconfirm>
                                );
                              }
                              return <span className="access-form-hint">No action</span>;
                            },
                          },
                        ]}
                      />
                    </>
                  )}
                  <p className="access-form-hint">
                    Invitation status is separate from active organization membership. Cancelling a
                    pending credential invitation does not remove organization access. No invitation
                    links or passwords are shown.
                  </p>
                </section>
              )}
              {result.status === 'Activated' &&
                !(
                  invitationRows.length > 0 &&
                  invitationRows.every((item) => item.state === 'Completed')
                ) && (
                  <Alert
                    showIcon
                    type="info"
                    className="access-notice"
                    title="Credential status is separate from organization access"
                    description={
                      <div>
                        <p>
                          Organization access is ready. Credential activation is separate from
                          membership; review the current invitation state above.
                        </p>
                        <p>
                          In the LOCAL/UAT test environment, an authenticated Organization
                          Administrator can open the protected LOCAL welcome for the invited person
                          without seeing any tester authorization. In higher environments, the
                          person follows their own verified email invitation.
                        </p>
                        <p>
                          Do not use your administrator session to activate the person’s account.
                          Sign-in and workspace authorization remain separate.
                        </p>
                      </div>
                    }
                  />
                )}
              <Progress
                percent={Math.round((verified / Math.max(result.rowCount, 1)) * 100)}
                status={
                  result.status === 'Failed'
                    ? 'exception'
                    : result.status === 'Activated'
                      ? 'success'
                      : 'normal'
                }
              />
              <span className="access-form-hint">
                {String(verified)} of {String(result.rowCount)} identities verified
              </span>
              {result.errorCode && (
                <Alert
                  className="access-notice"
                  type="warning"
                  showIcon
                  title={result.errorCode.toLowerCase().replaceAll('_', ' ')}
                />
              )}
              <Table
                size="small"
                rowKey="rowNumber"
                pagination={{ pageSize: 10 }}
                dataSource={result.identities}
                columns={[
                  { title: 'Row', dataIndex: 'rowNumber' },
                  { title: 'Person', dataIndex: 'normalizedEmail' },
                  {
                    title: 'Identity',
                    dataIndex: 'actorId',
                    render: (actor: string | null) => (
                      <Tag color={actor ? 'success' : 'default'}>
                        {actor ? 'Verified' : 'Pending'}
                      </Tag>
                    ),
                  },
                ]}
              />
              <Collapse
                ghost
                items={[
                  {
                    key: 'reference',
                    label: 'Import reference',
                    children: <code>{result.id}</code>,
                  },
                ]}
              />
            </div>
          )}
        </div>
      </Drawer>
    </>
  );
}
