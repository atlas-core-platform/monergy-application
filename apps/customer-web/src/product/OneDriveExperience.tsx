import { Alert, Button, Checkbox, Select, Tag } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useWorkspaceSession } from '../access/workspaceSession';
import type { AccessApi } from '../access/accessApi';
import { driveFailureGuidance } from './driveFailureGuidance';
import './product.css';

interface Receipt {
  fileId: string;
  fileVersion: string;
  name: string;
  documentId: string;
  documentVersionId: string;
  sha256: string;
  importedAt: string;
}
interface View {
  accountLabel?: string | null;
  tenantId: string;
  customerId: string;
  provider: string;
  status: string;
  connectionId: string | null;
  version: number;
  folderName: string | null;
  refreshedAt: string | null;
  imports: Receipt[];
  dataDurability: string;
}
interface File {
  id: string;
  name: string;
  mimeType: string;
  version: string;
  size: number;
  canDownload: boolean;
  trashed: boolean;
  parents: string[];
  eTag: string | null;
}
interface Page {
  items: File[];
  nextPageToken: string | null;
}
interface State {
  api: AccessApi;
  scope: string;
  view: View | null;
  page: Page | null;
  folders: boolean;
  busy: boolean;
  error: string;
  notice: string;
  authorizationUrl?: string;
}
interface PendingImport {
  scope: string;
  connectionVersion: number;
  fileId: string;
  fileVersion: string;
  name: string;
}
interface RunOptions {
  preservePage?: boolean;
  failure?: (error: unknown) => string;
  confirmed?: () => void;
  failed?: (error: unknown) => void;
}
const identifier = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z0-9_!-]{1,200}$/.test(value);
const contentTypes = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
function validReceipt(value: Receipt | null | undefined) {
  return (
    value &&
    identifier(value.fileId) &&
    /^[a-f0-9]{64}$/.test(value.fileVersion) &&
    typeof value.name === 'string' &&
    identifier(value.documentId) &&
    identifier(value.documentVersionId) &&
    /^[a-f0-9]{64}$/.test(value.sha256) &&
    Number.isFinite(Date.parse(value.importedAt))
  );
}
function validView(value: View | null | undefined, tenant: string, customer: string) {
  return (
    value?.tenantId === tenant &&
    value.customerId === customer &&
    value.provider === 'OneDrive' &&
    [
      'Not configured',
      'Configured',
      'Waiting permission',
      'Choose folder',
      'Connected',
      'Needs attention',
      'Permission expired',
      'Disconnected',
      'Disconnected; Microsoft revocation unconfirmed',
    ].includes(value.status) &&
    (value.accountLabel == null || typeof value.accountLabel === 'string') &&
    Number.isSafeInteger(value.version) &&
    value.version >= 0 &&
    (value.connectionId === null || /^[a-f0-9]{32}$/.test(value.connectionId)) &&
    (value.refreshedAt === null || Number.isFinite(Date.parse(value.refreshedAt))) &&
    (value.folderName === null || typeof value.folderName === 'string') &&
    Array.isArray(value.imports) &&
    value.imports.every(validReceipt)
  );
}
function validPage(value: Page | null | undefined) {
  return (
    value &&
    Array.isArray(value.items) &&
    value.items.length <= 50 &&
    (value.nextPageToken === null ||
      (typeof value.nextPageToken === 'string' && value.nextPageToken.length <= 2048)) &&
    value.items.every(
      (file) =>
        identifier(file.id) &&
        typeof file.name === 'string' &&
        file.name.length <= 1000 &&
        typeof file.mimeType === 'string' &&
        /^[a-f0-9]{64}$/.test(file.version) &&
        Number.isSafeInteger(file.size) &&
        typeof file.canDownload === 'boolean' &&
        typeof file.trashed === 'boolean',
    )
  );
}
function importable(file: File) {
  return (
    !file.trashed &&
    file.canDownload &&
    contentTypes.has(file.mimeType) &&
    file.size > 0 &&
    file.size <= 1048576 &&
    Boolean(file.eTag)
  );
}

export default function OneDriveExperience() {
  const { api, session, authorization } = useWorkspaceSession();
  const customer = authorization?.area === 'product' ? authorization.context : null;
  const scope = JSON.stringify([
    session?.tenantId,
    session?.actorId,
    session?.authenticationContextId,
    session?.subjectVersion,
    customer?.customerId,
  ]);
  const allowed = customer?.capabilities.includes('integration-gateway.connection.manage');
  const [state, setState] = useState<State | null>(null);
  const [accept, setAccept] = useState(false);
  const [selection, setSelection] = useState<string | undefined>();
  const [folderConsent, setFolderConsent] = useState(false);
  const [disconnect, setDisconnect] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const active = useRef<AbortController | null>(null);
  const context = useRef({ api, scope });
  useLayoutEffect(() => {
    context.current = { api, scope };
  }, [api, scope]);
  const current = state?.api === api && state.scope === scope ? state : null;
  const pending = pendingImport?.scope === scope ? pendingImport : null;
  const view = current?.view;
  const busy = current?.busy ?? true;
  const run = useCallback(
    async (
      task: (signal: AbortSignal, previous: State) => Promise<Partial<State>>,
      options: RunOptions = {},
    ) => {
      if (!api || !customer || !allowed) return;
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      const previous: State =
        state?.api === api && state.scope === scope
          ? state
          : {
              api,
              scope,
              view: null,
              page: null,
              folders: false,
              busy: false,
              error: '',
              notice: '',
            };
      setState({ ...previous, busy: true, error: '', notice: '' });
      try {
        const result = await task(controller.signal, previous);
        if (
          !controller.signal.aborted &&
          context.current.api === api &&
          context.current.scope === scope
        ) {
          options.confirmed?.();
          setState({ ...previous, ...result, busy: false, error: '' });
        }
      } catch (error) {
        if (
          !controller.signal.aborted &&
          context.current.api === api &&
          context.current.scope === scope
        ) {
          options.failed?.(error);
          setState({
            ...previous,
            page: options.preservePage ? previous.page : null,
            busy: false,
            error: options.failure?.(error) ?? driveFailureGuidance(error, 'OneDrive').message,
          });
        }
      }
    },
    [api, customer, allowed, scope, state],
  );
  const load = useCallback(
    async (signal: AbortSignal): Promise<Partial<State>> => {
      if (!api || !customer || !session) throw new Error('CONTEXT_REQUIRED');
      const result = await api.oneDrive<View>('', undefined, signal);
      if (!validView(result, session.tenantId, customer.customerId))
        throw new Error('INVALID_CONNECTION');
      return { view: result, page: null, authorizationUrl: undefined };
    },
    [api, customer, session],
  );
  // Context changes clear both rendered values and pending mutation intents.
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    const timer = window.setTimeout(() => {
      setAccept(false);
      setSelection(undefined);
      setFolderConsent(false);
      setDisconnect(false);
      setPendingImport(null);
      if (!api || !allowed) return;
      setState({
        api,
        scope,
        view: null,
        page: null,
        folders: false,
        busy: true,
        error: '',
        notice: '',
      });
      void load(controller.signal)
        .then((result) => {
          if (!controller.signal.aborted)
            setState({
              api,
              scope,
              view: null,
              page: null,
              folders: false,
              busy: false,
              error: '',
              notice: '',
              ...result,
            });
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setState({
              api,
              scope,
              view: null,
              page: null,
              folders: false,
              busy: false,
              error: 'Connection status is unavailable. Refresh to try again.',
              notice: '',
            });
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      active.current?.abort();
    };
  }, [api, allowed, scope, load]);
  if (!customer || !api)
    return (
      <main className="product-page">
        <h1>Connections</h1>
        <p>Open your customer workspace to manage connections.</p>
      </main>
    );
  if (!allowed)
    return (
      <main className="product-page">
        <h1>Connections</h1>
        <p>
          Your current access does not allow managing connections. Ask your organization
          administrator for connection access.
        </p>
      </main>
    );
  const list = (folders: boolean, page?: string) => {
    setSelection(undefined);
    setFolderConsent(false);
    setPendingImport(null);
    void run(async (signal) => {
      const result = await api.oneDrive<Page>(
        folders ? 'folders' : 'files',
        undefined,
        signal,
        page,
      );
      if (!validPage(result)) throw new Error('INVALID_FILES');
      return { page: result, folders };
    });
  };
  const importFile = (intent: PendingImport) => {
    setPendingImport(intent);
    void run(
      async (signal) => {
        const result = await api.oneDrive<Receipt>(
          'import',
          { version: intent.connectionVersion, id: intent.fileId, fileVersion: intent.fileVersion },
          signal,
        );
        if (
          !validReceipt(result) ||
          result.fileId !== intent.fileId ||
          result.fileVersion !== intent.fileVersion
        )
          throw new Error('INVALID_IMPORT');
        const updated = await load(signal);
        return {
          ...updated,
          notice: `${intent.name} import confirmed. Open Documents to review and process it.`,
        };
      },
      {
        preservePage: true,
        failure: (error) => {
          const guidance = driveFailureGuidance(error, 'OneDrive');
          return guidance.retainExactImport
            ? `The import result was not confirmed. ${guidance.message} Retry this exact file version before starting another import.`
            : guidance.message;
        },
        failed: (error) => {
          if (!driveFailureGuidance(error, 'OneDrive').retainExactImport) setPendingImport(null);
        },
        confirmed: () => {
          setPendingImport(null);
        },
      },
    );
  };
  return (
    <main className="product-page" aria-busy={busy}>
      <h1>OneDrive</h1>
      <p>
        <a href="/connections">All connections</a> ·{' '}
        <a href="/connections/google-drive">Google Drive</a>
      </p>
      <p>
        Choose an existing folder to use as your Monergy document source. Import supported files
        when you need them; nothing is imported automatically.
      </p>
      {current?.error && (
        <Alert
          type="warning"
          title={current.error}
          showIcon
          action={
            pending ? (
              <Button
                disabled={busy}
                onClick={() => {
                  importFile(pending);
                }}
              >
                Retry exact import
              </Button>
            ) : undefined
          }
        />
      )}
      {current?.notice && <Alert type="success" title={current.notice} showIcon />}
      <Button
        disabled={busy}
        onClick={() => {
          setPendingImport(null);
          void run((signal) => load(signal));
        }}
      >
        Refresh connection
      </Button>
      {view && (
        <>
          <p>
            <Tag>{view.status}</Tag>
            {view.folderName && (
              <>
                Folder: <strong>{view.folderName}</strong>
              </>
            )}
          </p>
          {view.accountLabel && <p>Microsoft account: {view.accountLabel}</p>}
          {view.refreshedAt && (
            <p>Last confirmed refresh: {new Date(view.refreshedAt).toLocaleString()}</p>
          )}
          <p>
            {view.dataDurability}. Imported files do not change financial information until you
            review and confirm extracted details.
          </p>
          {view.status === 'Not configured' && (
            <Alert
              type="info"
              title="Your organization has not configured OneDrive. An administrator can provide its Microsoft OAuth configuration during onboarding. You can still upload documents directly."
            />
          )}
          {[
            'Configured',
            'Disconnected',
            'Disconnected; Microsoft revocation unconfirmed',
          ].includes(view.status) && (
            <section aria-label="Connect OneDrive">
              <p>
                Microsoft will request read access to your files and permission to maintain access
                while you are offline. Monergy lists folders so you can choose one, then imports
                only files directly inside that folder. It does not edit or delete Microsoft files.
              </p>
              <p>
                Your Monergy permission lasts up to 90 days. You can disconnect sooner. Your
                Microsoft organization may require administrator approval.
              </p>
              <Checkbox
                checked={accept}
                disabled={busy}
                onChange={(event) => {
                  setAccept(event.target.checked);
                }}
              >
                I allow OneDrive access for document import as described above.
              </Checkbox>
              <Button
                disabled={busy || !accept}
                onClick={() => {
                  setPendingImport(null);
                  void run(async (signal) => {
                    const result = await api.oneDrive<{ authorizationUrl: string }>(
                      'authorize',
                      { acceptReadAccess: true },
                      signal,
                    );
                    const url = new URL(result.authorizationUrl);
                    if (
                      url.origin !== 'https://login.microsoftonline.com' ||
                      url.pathname !== '/common/oauth2/v2.0/authorize'
                    )
                      throw new Error('INVALID_AUTHORIZATION');
                    const updated = await load(signal);
                    return { ...updated, authorizationUrl: url.href };
                  });
                }}
              >
                Prepare connection
              </Button>
            </section>
          )}
          {current.authorizationUrl && (
            <p>
              <a href={current.authorizationUrl} target="_blank" rel="noopener noreferrer">
                Continue to Microsoft
              </a>
              . Then return here and refresh the connection.
            </p>
          )}
          {view.status === 'Waiting permission' && (
            <p>
              Finish authorization in Microsoft, then refresh. If that window is unavailable,
              disconnect and start again.
            </p>
          )}
          {['Choose folder', 'Connected'].includes(view.status) && (
            <section aria-label="Drive folder and files">
              <Button
                disabled={busy}
                onClick={() => {
                  list(true);
                }}
              >
                Choose folder
              </Button>
              {view.status === 'Connected' && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    list(false);
                  }}
                >
                  Refresh files
                </Button>
              )}
              {current.page && (
                <>
                  {current.folders ? (
                    <>
                      <Select
                        aria-label="OneDrive folder"
                        placeholder="Select a folder"
                        value={selection}
                        style={{ minWidth: 240 }}
                        disabled={busy}
                        onChange={(value) => {
                          setSelection(value);
                          setFolderConsent(false);
                        }}
                        options={current.page.items.map((file) => ({
                          value: file.id,
                          label: file.name,
                        }))}
                      />
                      <Button
                        disabled={busy || !selection}
                        onClick={() => {
                          if (selection) list(true, 'folder:' + selection);
                        }}
                      >
                        Browse selected folder
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() => {
                          list(true);
                        }}
                      >
                        Back to root
                      </Button>
                      <Checkbox
                        checked={folderConsent}
                        disabled={busy || !selection}
                        onChange={(event) => {
                          setFolderConsent(event.target.checked);
                        }}
                      >
                        I allow imports from this folder.
                      </Checkbox>
                      <Button
                        disabled={busy || !selection || !folderConsent}
                        onClick={() => {
                          setPendingImport(null);
                          void run(async (signal) => {
                            const result = await api.oneDrive<View>(
                              'folder',
                              {
                                version: view.version,
                                id: selection,
                                fileVersion: null,
                                acceptFolderImport: true,
                              },
                              signal,
                            );
                            if (!validView(result, customer.tenantId, customer.customerId))
                              throw new Error('INVALID_CONNECTION');
                            return {
                              view: result,
                              page: null,
                              notice:
                                'Folder connected. Select Refresh files to choose documents to import.',
                            };
                          });
                        }}
                      >
                        Use this folder
                      </Button>
                    </>
                  ) : (
                    <>
                      <p>
                        Supported PDF, PNG, JPEG, text, CSV and XLSX files up to 1 MiB. OneNote
                        notebooks, shortcuts, subfolders and larger files are not imported.
                      </p>
                      <ul>
                        {current.page.items.map((file) => {
                          const retry =
                            pending?.connectionVersion === view.version &&
                            pending.fileId === file.id &&
                            pending.fileVersion === file.version;
                          return (
                            <li key={file.id}>
                              <strong>{file.name}</strong> — {Math.ceil(file.size / 1024)} KiB{' '}
                              {importable(file) ? (
                                <Button
                                  disabled={busy || Boolean(pending && !retry)}
                                  onClick={() => {
                                    importFile(
                                      retry
                                        ? pending
                                        : {
                                            scope,
                                            connectionVersion: view.version,
                                            fileId: file.id,
                                            fileVersion: file.version,
                                            name: file.name,
                                          },
                                    );
                                  }}
                                >
                                  {retry ? `Retry ${file.name}` : `Import ${file.name}`}
                                </Button>
                              ) : (
                                <span>Not supported for import</span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                  {current.page.items.length === 0 && <p>No items in this page.</p>}
                  {current.page.nextPageToken && (
                    <Button
                      disabled={busy}
                      onClick={() => {
                        if (current.page?.nextPageToken)
                          list(current.folders, current.page.nextPageToken);
                      }}
                    >
                      Next page
                    </Button>
                  )}
                </>
              )}
            </section>
          )}
          {view.connectionId && !view.status.startsWith('Disconnected') && (
            <section aria-label="Disconnect OneDrive">
              <p>
                Disconnect stops new imports and removes saved Microsoft tokens. Previously imported
                documents remain in Documents.
              </p>
              <Checkbox
                checked={disconnect}
                disabled={busy}
                onChange={(event) => {
                  setDisconnect(event.target.checked);
                }}
              >
                Stop this connection.
              </Checkbox>
              <Button
                danger
                disabled={busy || !disconnect}
                onClick={() => {
                  setPendingImport(null);
                  void run(async (signal) => {
                    const result = await api.oneDrive<View>(
                      'disconnect',
                      { version: view.version },
                      signal,
                    );
                    if (!validView(result, customer.tenantId, customer.customerId))
                      throw new Error('INVALID_CONNECTION');
                    return { view: result, page: null, authorizationUrl: undefined };
                  });
                }}
              >
                Disconnect
              </Button>
            </section>
          )}
          {view.status === 'Disconnected; Microsoft revocation unconfirmed' && (
            <Alert
              type="warning"
              title="Monergy has stopped this connection and erased its tokens. Revocation could not be confirmed. Review this app in your Microsoft account permissions to remove access there."
            />
          )}
          {view.imports.length > 0 && (
            <section aria-label="Import history">
              <h2>Imported documents</h2>
              <ul>
                {view.imports.map((item) => (
                  <li key={item.documentVersionId}>
                    {item.name} — {new Date(item.importedAt).toLocaleString()} —{' '}
                    <a href={'/evidence?version=' + encodeURIComponent(item.documentVersionId)}>
                      Open document
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}
