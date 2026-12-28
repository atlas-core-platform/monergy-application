import { WorkspaceIcon } from '@monergy/ui-foundation';
import {
  Alert,
  Button,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
  Tooltip,
  Select,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AccessApiError, displayError, recordId } from './accessApi';
import type { AccessApi, AccessArea, AccessPage, AccessRecord } from './accessApi';
import { AccessEditor } from './AccessEditor';
import { ImportDrawer } from './ImportDrawer';
import { AccessOperationPage } from './AccessOperations';
import { useWorkspaceSession } from './workspaceSession';
import { WorkspaceSessionProvider } from './WorkspaceSessionProvider';
import { WorkspaceEntry } from './WorkspaceEntry';
import { AccessOverview } from './AccessOverview';
import { ClassificationReview } from './ClassificationReview';
import { DocumentMonitoring } from './DocumentMonitoring';
import { AuditLog } from './AuditLog';
import { ProcessingStatus } from './ProcessingStatus';
import { CustomerManagement } from './CustomerManagement';
import { CustomerRelationships } from './CustomerRelationships';
import { AccessRequests } from './AccessRequests';
import { ConnectedServices } from './ConnectedServices';
import './access.css';

const areas: { value: AccessArea; label: string; description: string }[] = [
  {
    value: 'members',
    label: 'People',
    description:
      'Add people and manage their business role, status and Organization Administrator authority.',
  },
  {
    value: 'roles',
    label: 'Roles',
    description: 'Define business roles and associate the permissions each role needs.',
  },
  {
    value: 'permissions',
    label: 'Access Permissions',
    description: 'Choose what each access permission allows.',
  },
  {
    value: 'groups',
    label: 'Teams',
    description: 'Organize people into teams without changing their access.',
  },
  {
    value: 'imports',
    label: 'Onboarding history',
    description: 'Review single-user and bulk onboarding requests, including incomplete requests.',
  },
  {
    value: 'resource-grants',
    label: 'Individual access',
    description:
      'Give a person access to a specific customer record when their role requires it. Customer relationships are managed in Assigned customers.',
  },
];

export default function AccessExperience({
  path = '/access/users',
  embedded = false,
}: {
  path?: string;
  embedded?: boolean;
}) {
  return (
    <WorkspaceSessionProvider>
      <WorkspaceEntry>
        <AuthenticatedAccess path={path} embedded={embedded} />
      </WorkspaceEntry>
    </WorkspaceSessionProvider>
  );
}

const routes: Record<string, AccessArea> = {
  '/access/users': 'members',
  '/access/users/history': 'imports',
  '/access/roles': 'roles',
  '/access/permissions': 'permissions',
  '/access/groups': 'groups',
  '/access/resources': 'resource-grants',
};
function AuthenticatedAccess({ path, embedded }: { path: string; embedded: boolean }) {
  const { session, api, signOut, recovery } = useWorkspaceSession();
  const [recovering, setRecovering] = useState(false);
  // Lifecycle failures are handled once by the provider-owned API, above every shell/portal.
  const fail = useCallback(() => undefined, []);
  if (!session || !api) return null;
  const area = routes[path];
  return (
    <main className="access-page">
      {!embedded && (
        <div className="access-context-bar">
          <span>
            <WorkspaceIcon name="shield" size={15} /> Organization Settings
            <span className="access-context-divider">/</span>Administrator
          </span>
          <Button
            size="small"
            type="text"
            onClick={() => {
              void signOut();
            }}
          >
            Sign out
          </Button>
        </div>
      )}
      {recovery && (
        <Alert
          type="warning"
          showIcon
          className="access-notice"
          title="Review the interrupted onboarding request"
          description="Check its status before starting another request. Reconnecting will not submit it again."
          action={
            <Button
              onClick={() => {
                setRecovering(true);
              }}
            >
              Review request
            </Button>
          }
        />
      )}
      {recovering && recovery && (
        <ImportDrawer
          api={api}
          importId={recovery.operationId}
          onClose={() => {
            setRecovering(false);
            api.forgetOperation();
          }}
          onChanged={() => undefined}
          onExpired={fail}
        />
      )}
      {path === '/access/connected-services' ? (
        <ConnectedServices
          key={session.tenantId + ':' + session.authenticationContextId}
          session={session}
        />
      ) : path === '/access/requests' ? (
        <AccessRequests
          key={session.tenantId + ':' + session.authenticationContextId}
          api={api}
          tenantId={session.tenantId}
          actorId={session.actorId}
        />
      ) : path === '/access/classifications' ? (
        <ClassificationReview
          key={session.tenantId + ':' + session.authenticationContextId}
          api={api}
          tenantId={session.tenantId}
        />
      ) : path === '/access/audit' ? (
        <AuditLog
          key={session.tenantId + ':' + session.authenticationContextId}
          api={api}
          tenantId={session.tenantId}
          actorId={session.actorId}
        />
      ) : path === '/access/documents' ? (
        <DocumentMonitoring
          key={session.tenantId + ':' + session.authenticationContextId}
          api={api}
          tenantId={session.tenantId}
          actorId={session.actorId}
        />
      ) : path === '/access/processing' ? (
        <ProcessingStatus
          key={session.tenantId + ':' + session.authenticationContextId}
          api={api}
          tenantId={session.tenantId}
          actorId={session.actorId}
        />
      ) : path === '/access/customers' ? (
        <CustomerManagement
          key={session.tenantId + ':' + session.authenticationContextId}
          api={api}
          tenantId={session.tenantId}
          actorId={session.actorId}
        />
      ) : path === '/access' ? (
        <AccessOverview api={api} onExpired={fail} />
      ) : area === 'resource-grants' ? (
        <CustomerRelationships
          api={api}
          legacy={<Administration area={area} api={api} onExpired={fail} />}
        />
      ) : area ? (
        <Administration key={area} area={area} api={api} onExpired={fail} />
      ) : path === '/access/activity' || path === '/access/sessions' ? (
        <AccessOperationPage
          key={path}
          view={path.endsWith('activity') ? 'audit' : 'sessions'}
          api={api}
          onExpired={fail}
        />
      ) : (
        <Empty description="This Organization Settings page does not exist.">
          <Button href="/access">Return to overview</Button>
        </Empty>
      )}
    </main>
  );
}
function Administration({
  area,
  api,
  onExpired,
}: {
  area: AccessArea;
  api: AccessApi;
  onExpired: (failure: unknown) => void;
}) {
  const [roleNames, setRoleNames] = useState<Record<string, string>>({});
  const [credentialStates, setCredentialStates] = useState<
    Record<string, { state: string; expiresAt?: string | null }>
  >({});
  const [credentialDeliveryEnabled, setCredentialDeliveryEnabled] = useState<boolean | null>(null);
  const [recoveryActor, setRecoveryActor] = useState<string | null>(null);
  const [credentialHandoff, setCredentialHandoff] = useState<{
    email: string;
    purpose: 'activation' | 'recovery';
  } | null>(null);
  const [resourceNames, setResourceNames] = useState<Record<string, string>>({});
  const [page, setPage] = useState<AccessPage | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<{ record?: AccessRecord } | null>(null);
  const [importId, setImportId] = useState<string | null | undefined>(undefined);
  const [single, setSingle] = useState(false);
  const onboardingOpener = useRef<HTMLElement | null>(null);
  const pendingFocus = useRef<HTMLElement | null>(null);
  const [revision, setRevision] = useState(0);
  const fail = useCallback(
    (failure: unknown) => {
      if (failure instanceof AccessApiError && (failure.status === 401 || failure.status === 403)) {
        onExpired(failure);
        return;
      }
      setError(displayError(failure));
    },
    [onExpired],
  );
  // A new tenant/session mounts a new Administration component. Cancelled loads
  // cannot repopulate the next tenant's view or replace a newer selected page.
  useEffect(() => {
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted;
    void api
      .list(area, undefined, controller.signal)
      .then(async (result) => {
        const roles =
          area === 'members' ? await api.all('roles', controller.signal, result.policyVersion) : [];
        if (!controller.signal.aborted) {
          setRoleNames(
            roles.reduce<Record<string, string>>((names, role) => {
              if (role.id) names[role.id] = role.label ?? role.code ?? role.id;
              return names;
            }, {}),
          );
          setPage(result);
          setError('');
          if (area === 'members') {
            try {
              const states: Record<string, { state: string; expiresAt?: string | null }> = {};
              let cursor: string | null = null;
              let delivery = false;
              for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
                const path =
                  'local/v1/administration/persona-invitations' +
                  (cursor ? '?after=' + encodeURIComponent(cursor) : '');
                const statusPage: {
                  items: { actorId: string; state: string; expiresAt?: string | null }[];
                  nextCursor: string | null;
                  deliveryEnabled: boolean;
                } = await api.owner('identity', path, controller.signal);
                delivery = statusPage.deliveryEnabled;
                for (const item of statusPage.items)
                  states[item.actorId] = { state: item.state, expiresAt: item.expiresAt };
                cursor = statusPage.nextCursor;
                if (
                  !cursor ||
                  result.items.every(
                    (member) => !member.actorId || Object.hasOwn(states, member.actorId),
                  )
                )
                  break;
              }
              if (isCurrent()) {
                setCredentialStates(states);
                setCredentialDeliveryEnabled(delivery);
              }
            } catch {
              if (isCurrent()) {
                setCredentialStates({});
                setCredentialDeliveryEnabled(null);
              }
            }
          }
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) fail(failure);
      });
    return () => {
      controller.abort();
    };
  }, [api, area, revision, fail]);
  const refresh = () => {
    setPage(null);
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    if (area !== 'resource-grants' || !page) {
      return;
    }
    const controller = new AbortController();
    const types = [
      ...new Set(page.items.map((item) => item.resourceType).filter(Boolean)),
    ] as string[];
    void Promise.all(
      types.map(async (resourceType) => {
        try {
          const directory = await api.resourceDirectory(resourceType, controller.signal);
          return directory.items;
        } catch {
          return [];
        }
      }),
    ).then((groups) => {
      if (controller.signal.aborted) return;
      setResourceNames(
        Object.fromEntries(
          groups.flat().map((resource) => [resource.resourceId, resource.displayName]),
        ),
      );
    });
    return () => {
      controller.abort();
    };
  }, [api, area, page]);
  useEffect(() => {
    if (!page || !pendingFocus.current) return;
    const target = pendingFocus.current;
    pendingFocus.current = null;
    // Closing onboarding reloads the directory and temporarily disables its actions.
    // Restore the opener once enabled, unless the user has moved focus elsewhere.
    if (target.isConnected && document.activeElement === document.body)
      target.focus({ preventScroll: true });
  }, [page]);
  const changed = (message: string) => {
    setNotice(message);
    refresh();
  };
  const loadMore = async () => {
    if (!page?.nextCursor) return;
    setBusy(true);
    try {
      const next = await api.list(area, page.nextCursor);
      if (next.policyVersion !== page.policyVersion)
        throw new AccessApiError(409, 'POLICY_VERSION_CONFLICT');
      setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  };
  const selected = areas.find((item) => item.value === area) ?? areas[0];
  const filtered =
    page?.items.filter(
      (record) =>
        [
          record.normalizedEmail,
          record.label,
          record.code,
          record.status,
          record.resourceId ? resourceNames[record.resourceId] : undefined,
          record.actorId,
          record.businessRoleId ? roleNames[record.businessRoleId] : undefined,
        ].some((value) => value?.toLowerCase().includes(query.toLowerCase())) &&
        (statusFilter === 'all' || record.status === statusFilter),
    ) ?? [];
  const columns: TableColumnsType<AccessRecord> = [
    {
      title:
        area === 'members'
          ? 'User'
          : area === 'imports'
            ? 'Import'
            : area === 'resource-grants'
              ? 'Business record'
              : 'Name',
      key: 'name',
      render: (_, record) => (
        <button
          className="access-record-button"
          type="button"
          onClick={() => {
            if (area === 'imports') setImportId(record.id);
            else setEditor({ record });
          }}
        >
          <span className={`access-record-avatar ${area === 'members' ? '' : 'is-object'}`}>
            {area === 'members' ? (
              (record.normalizedEmail ?? '?').slice(0, 2).toUpperCase()
            ) : (
              <WorkspaceIcon name={area === 'groups' ? 'users' : 'shield'} size={18} />
            )}
          </span>
          <span>
            <strong>
              {area === 'imports'
                ? record.rowCount === 1
                  ? 'Single-person onboarding'
                  : `Batch onboarding · ${String(record.rowCount ?? 0)} people`
                : (record.label ??
                  record.normalizedEmail ??
                  (record.resourceId
                    ? (resourceNames[record.resourceId] ?? 'Restricted business record')
                    : record.id))}
            </strong>
            <small>
              {area === 'imports'
                ? record.id
                : record.normalizedEmail && record.label
                  ? record.normalizedEmail
                  : (record.code ?? '')}
            </small>
          </span>
        </button>
      ),
    },
    ...(area === 'members'
      ? [
          {
            title: 'Status',
            key: 'status',
            render: (_: unknown, record: AccessRecord) => (
              <Tag color={record.status === 'Active' ? 'success' : 'default'}>{record.status}</Tag>
            ),
          },
          {
            title: 'Business role',
            key: 'role',
            render: (_: unknown, record: AccessRecord) =>
              record.businessRoleId ? (
                (roleNames[record.businessRoleId] ?? 'Business role assigned')
              ) : (
                <span className="access-secondary">None assigned</span>
              ),
          },
          {
            title: 'Credential',
            key: 'credential',
            render: (_: unknown, record: AccessRecord) => {
              const status = record.actorId ? credentialStates[record.actorId] : undefined;
              return (
                <Space orientation="vertical" size={0}>
                  <Tag
                    color={
                      status?.state === 'Completed'
                        ? 'success'
                        : status?.state === 'Pending'
                          ? 'processing'
                          : 'default'
                    }
                  >
                    {credentialDeliveryEnabled === null
                      ? 'Unavailable'
                      : (status?.state ?? 'Not sent')}
                  </Tag>
                  {status?.state === 'Pending' && status.expiresAt && (
                    <small>Expires {new Date(status.expiresAt).toLocaleString()}</small>
                  )}
                </Space>
              );
            },
          },
          {
            title: 'Credential action',
            key: 'credentialAction',
            render: (_: unknown, record: AccessRecord) => {
              const status = record.actorId ? credentialStates[record.actorId] : undefined;
              if (!record.normalizedEmail || !record.actorId || credentialDeliveryEnabled === null)
                return 'Unavailable';
              const { actorId, normalizedEmail } = record;
              if (status?.state === 'Completed' && credentialDeliveryEnabled)
                return (
                  <Popconfirm
                    title="Send password recovery code?"
                    description="A verification code goes to this person’s configured email. Their membership and role do not change."
                    onConfirm={() => {
                      void (async () => {
                        setRecoveryActor(actorId);
                        try {
                          await api.requestPersonaRecovery(normalizedEmail);
                          setNotice(
                            'If this account is eligible, a recovery code will be sent to the person.',
                          );
                        } catch (failure) {
                          fail(failure);
                        } finally {
                          setRecoveryActor(null);
                        }
                      })();
                    }}
                  >
                    <Button size="small" disabled={recoveryActor !== null}>
                      Send recovery code
                    </Button>
                  </Popconfirm>
                );
              if (status?.state === 'Completed')
                return (
                  <Button
                    size="small"
                    onClick={() => {
                      setCredentialHandoff({ email: normalizedEmail, purpose: 'recovery' });
                    }}
                  >
                    Recovery instructions
                  </Button>
                );
              if (credentialDeliveryEnabled)
                return (
                  <Popconfirm
                    title="Send credential invitation?"
                    description="A verification code goes to this person’s configured email. Organization access is unchanged."
                    onConfirm={() => {
                      void (async () => {
                        setRecoveryActor(actorId);
                        try {
                          const result = await api.sendPersonaInvitation<{ state: string }>(
                            actorId,
                          );
                          if (result.state !== 'Accepted')
                            throw new Error('INVITATION_NOT_CONFIRMED');
                          setNotice(
                            'Invitation delivery was requested. Refresh to review its current status.',
                          );
                          refresh();
                        } catch (failure) {
                          fail(failure);
                        } finally {
                          setRecoveryActor(null);
                        }
                      })();
                    }}
                  >
                    <Button size="small" disabled={recoveryActor !== null}>
                      Send invitation
                    </Button>
                  </Popconfirm>
                );
              return (
                <Button
                  size="small"
                  onClick={() => {
                    setCredentialHandoff({ email: normalizedEmail, purpose: 'activation' });
                  }}
                >
                  Activation instructions
                </Button>
              );
            },
          },
          {
            title: 'Administrator',
            key: 'authority',
            render: (_: unknown, record: AccessRecord) => (
              <span className="access-secondary">
                {record.tenantAdmin ? 'Organization Administrator' : 'No'}
              </span>
            ),
          },
        ]
      : area === 'imports'
        ? [
            {
              title: 'State',
              dataIndex: 'status',
              key: 'status',
              render: (value: string) => (
                <Tag
                  color={
                    value === 'Activated' ? 'success' : value === 'Failed' ? 'error' : 'default'
                  }
                >
                  {value}
                </Tag>
              ),
            },
            { title: 'People', dataIndex: 'rowCount', key: 'rows' },
          ]
        : [
            {
              title: 'Includes',
              key: 'includes',
              render: (_: unknown, record: AccessRecord) => (
                <span className="access-secondary">
                  {area === 'permissions'
                    ? `${String(record.grants?.length ?? 0)} allowed actions`
                    : area === 'roles'
                      ? `${String(record.permissionIds?.length ?? 0)} permissions`
                      : area === 'groups'
                        ? `${String(record.memberCount ?? 0)} people`
                        : 'Individual access'}
                </span>
              ),
            },
          ]),
    {
      title: <span className="sr-only">Actions</span>,
      key: 'open',
      width: 108,
      render: (_, record) => (
        <Tooltip title="Open details">
          <Button
            type="text"
            aria-label={`Open ${record.normalizedEmail ?? record.label ?? (record.resourceId ? (resourceNames[record.resourceId] ?? 'restricted business record') : record.id) ?? 'details'}`}
            icon={<WorkspaceIcon name="arrow" size={15} />}
            iconPlacement="end"
            onClick={() => {
              if (area === 'imports') setImportId(record.id);
              else setEditor({ record });
            }}
          >
            Manage
          </Button>
        </Tooltip>
      ),
    },
  ];
  return (
    <>
      <header className="access-page-header">
        <div>
          <h1>{selected?.label}</h1>
          <p>{selected?.description}</p>
        </div>
        <Space wrap>
          {area === 'members' && (
            <Button
              disabled={!page}
              icon={<WorkspaceIcon name="upload" size={16} />}
              onClick={(event) => {
                onboardingOpener.current = event.currentTarget;
                setSingle(false);
                setImportId(null);
              }}
            >
              Import people
            </Button>
          )}
          {area === 'imports' ? <Button href="/access/users">Back to people</Button> : null}
          <Button
            type="primary"
            disabled={!page}
            icon={<WorkspaceIcon name={area === 'members' ? 'users' : 'access'} size={16} />}
            onClick={(event) => {
              if (area === 'members' || area === 'imports') {
                onboardingOpener.current = event.currentTarget;
                setSingle(area === 'members');
                setImportId(null);
              } else setEditor({});
            }}
          >
            {area === 'members'
              ? 'Create person'
              : area === 'imports'
                ? 'Import people'
                : `Create ${area === 'resource-grants' ? 'individual access' : area.slice(0, -1)}`}
          </Button>
        </Space>
      </header>
      {error && (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            <Button size="small" onClick={refresh}>
              Refresh
            </Button>
          }
          className="access-notice"
        />
      )}
      {notice && (
        <Alert
          type="success"
          showIcon
          title={notice}
          closable={{
            onClose: () => {
              setNotice('');
            },
          }}
          className="access-notice"
        />
      )}
      <section className="access-panel" aria-label={selected?.label} aria-busy={!page && !error}>
        {!page && !error && (
          <span className="sr-only" role="status">
            Loading records…
          </span>
        )}
        <div className="access-search-row">
          <Input
            allowClear
            prefix={<WorkspaceIcon name="search" size={17} />}
            aria-label="Filter loaded records"
            placeholder={
              area === 'members'
                ? 'Filter loaded people by email or role'
                : 'Filter loaded records…'
            }
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
          {area === 'members' && (
            <Select
              className="access-status-filter"
              aria-label="Filter loaded people by status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'Active', label: 'Active' },
                { value: 'Disabled', label: 'Disabled' },
                { value: 'PendingIdentity', label: 'Pending identity' },
              ]}
            />
          )}
          <Button className="access-refresh" onClick={refresh} disabled={busy || (!page && !error)}>
            Refresh
          </Button>
        </div>
        <Table<AccessRecord>
          columns={columns}
          dataSource={filtered}
          rowKey={recordId}
          pagination={false}
          loading={!page && !error}
          scroll={filtered.length ? { x: area === 'members' ? 850 : 620 } : undefined}
          locale={{
            emptyText: (
              <Empty
                description={
                  error
                    ? 'Records could not be loaded. Refresh to try again.'
                    : !page
                      ? 'Loading records…'
                      : query || statusFilter !== 'all'
                        ? 'No loaded records match. Clear the filter or load more records.'
                        : `No ${selected?.label.toLowerCase() ?? 'records'} yet. Use the action above to get started.`
                }
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              >
                {page && (query || statusFilter !== 'all') && (
                  <Button
                    onClick={() => {
                      setQuery('');
                      setStatusFilter('all');
                    }}
                  >
                    Clear filters
                  </Button>
                )}
              </Empty>
            ),
          }}
        />
        {page && (
          <div className="access-table-footer" role="status">
            <span>
              {filtered.length} of {page.items.length} loaded records · Filters apply only to loaded
              records
            </span>
            <span>{page.nextCursor ? 'More records available' : 'No more records to load'}</span>
          </div>
        )}
        {page?.nextCursor && (
          <div className="access-load-more">
            <Button
              onClick={() => {
                void loadMore();
              }}
              loading={busy}
            >
              Load more
            </Button>
          </div>
        )}
      </section>
      <div className="access-directory-support">
        <div className="access-bottom-note">
          <WorkspaceIcon name="shield" size={17} />
          <p>
            Organization Administrators manage access. Business permissions come from the person’s
            assigned role and any individual access they have been given.
          </p>
        </div>
        {area === 'members' && (
          <Button type="text" href="/access/users/history">
            Onboarding history
          </Button>
        )}
      </div>
      {editor && page && (
        <AccessEditor
          key={`${area}:${editor.record ? recordId(editor.record) : 'new'}`}
          area={area}
          record={editor.record}
          api={api}
          policyVersion={page.policyVersion}
          onClose={(reload) => {
            setEditor(null);
            if (reload) refresh();
          }}
          onSaved={(message) => {
            setEditor(null);
            changed(message);
          }}
          onExpired={fail}
          onReload={async () => {
            // Complete a revision-consistent read before enabling another edit. No mutation replay.
            const first = await api.list(area);
            const items = first.nextCursor
              ? await api.all(area, undefined, first.policyVersion)
              : first.items;
            const roles =
              area === 'members' ? await api.all('roles', undefined, first.policyVersion) : [];
            setRoleNames(
              Object.fromEntries(
                roles.map((role) => [role.id ?? '', role.label ?? role.code ?? role.id ?? '']),
              ),
            );
            setPage({ ...first, items, nextCursor: null });
            setEditor(null);
            setNotice(
              'Current information refreshed. Check the saved values before making another change.',
            );
          }}
        />
      )}
      <Modal
        title={
          credentialHandoff?.purpose === 'recovery' ? 'Password recovery' : 'Account activation'
        }
        open={credentialHandoff !== null}
        onCancel={() => {
          setCredentialHandoff(null);
        }}
        onOk={() => {
          setCredentialHandoff(null);
        }}
        okText="Close"
        cancelButtonProps={{ style: { display: 'none' } }}
      >
        <p>
          Give this page address to the person. They must open it in their own browser, signed out
          of any administrator account. They set their own password; you cannot do that for them.
        </p>
        {credentialHandoff && (
          <Input
            aria-label="Person's credential page address"
            readOnly
            value={
              window.location.origin +
              '/access?email=' +
              encodeURIComponent(credentialHandoff.email)
            }
          />
        )}
        <p>
          LOCAL/UAT activation or recovery requires protected tester authorization. In an
          email-enabled environment, the person uses their verified email code.
        </p>
      </Modal>
      {importId !== undefined && (
        <ImportDrawer
          api={api}
          single={single && !importId}
          importId={importId}
          onClose={() => {
            pendingFocus.current = importId ? null : onboardingOpener.current;
            setImportId(undefined);
            refresh();
          }}
          onChanged={changed}
          onExpired={fail}
        />
      )}
    </>
  );
}
