export type AccessArea =
  'members' | 'roles' | 'permissions' | 'groups' | 'imports' | 'resource-grants';
export interface TenantSession {
  tenantId: string;
  actorId: string;
  authenticationContextId: string;
  subjectVersion: number;
  expiresAt: string;
}
export interface Capability {
  capabilityId: string;
  service: string;
  displayName: string;
  resourceType: string | null;
  lifecycle: string;
}
export interface Grant {
  capabilityId: string;
  scope: 'Tenant' | 'Resource';
}
export interface ResourceDirectoryItem {
  resourceId: string;
  displayName: string;
  secondaryLabel?: string | null;
}
export interface ResourceDirectory {
  resourceType: string;
  items: ResourceDirectoryItem[];
}
export interface AccessRecord {
  id?: string;
  actorId?: string;
  normalizedEmail?: string;
  code?: string;
  label?: string;
  status?: string;
  businessRoleId?: string | null;
  tenantAdmin?: boolean;
  subjectVersion?: number;
  grants?: Grant[];
  permissionIds?: string[];
  memberCount?: number;
  rowCount?: number;
  attempts?: number;
  errorCode?: string | null;
  capabilityId?: string;
  resourceType?: string;
  resourceId?: string;
  customerId?: string;
  assignedAt?: string;
}
export interface AccessPage {
  policyVersion: number;
  items: AccessRecord[];
  nextCursor: string | null;
}
export interface ImportError {
  rowNumber: number;
  field: string;
  code: string;
}
export interface ImportPreview {
  valid: boolean;
  policyVersion: number;
  contentHash: string;
  rowCount: number;
  errors: ImportError[];
}
export interface ImportResult {
  id: string;
  status: string;
  contentHash: string;
  rowCount: number;
  policyVersion: number;
  errorCode: string | null;
  identities: { rowNumber: number; normalizedEmail: string; actorId: string | null }[];
}

export class AccessApiError extends Error {
  public readonly retryAfterSeconds: number | undefined;
  constructor(
    public readonly status: number,
    public readonly code: string,
    retryAfterSeconds?: number,
  ) {
    super(
      status === 401
        ? 'Your session has ended. Connect again to continue.'
        : status === 403
          ? 'This action is not included in your current access. Review your permissions and try again.'
          : status === 409
            ? 'The workspace changed or this operation conflicts with current access. Refresh and review before retrying.'
            : status === 503
              ? 'A required service is unavailable. Your request has not been confirmed. Refresh before retrying.'
              : 'The request could not be completed. Review the details and try again.',
    );
    this.name = 'AccessApiError';
    this.retryAfterSeconds =
      retryAfterSeconds !== undefined &&
      Number.isInteger(retryAfterSeconds) &&
      retryAfterSeconds >= 1 &&
      retryAfterSeconds <= 900
        ? retryAfterSeconds
        : undefined;
  }
}

async function read<T>(url: string, options: RequestInit): Promise<T> {
  const signal = AbortSignal.any([
    ...(options.signal ? [options.signal] : []),
    AbortSignal.timeout(url.startsWith('/product-api/v1/financial-qa/') ? 95_000 : 20_000),
  ]);
  let response: Response;
  try {
    response = await fetch(url, {
      cache: 'no-store',
      redirect: 'error',
      ...options,
      signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new AccessApiError(503, 'CONNECTION_UNAVAILABLE');
  }
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const code =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof data.error === 'string' &&
      /^[A-Z_]{1,100}$/.test(data.error)
        ? data.error
        : 'REQUEST_FAILED';
    const retryAfter = response.headers.get('Retry-After');
    const retryAfterSeconds =
      retryAfter && /^[1-9]\d{0,2}$/.test(retryAfter) && Number(retryAfter) <= 900
        ? Number(retryAfter)
        : undefined;
    throw new AccessApiError(response.status, code, retryAfterSeconds);
  }
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new AccessApiError(503, 'RESPONSE_UNAVAILABLE');
  }
}

export function sessionClientHeaders(
  userAgent: string = navigator.userAgent,
): Record<string, string> {
  const agent = userAgent.toLowerCase();
  const device = /ipad|tablet|kindle|silk/.test(agent)
    ? 'Tablet'
    : /mobi|iphone|android/.test(agent)
      ? 'Mobile'
      : 'Desktop';
  const client = agent.includes('edg/')
    ? 'Edge'
    : agent.includes('firefox/')
      ? 'Firefox'
      : agent.includes('chrome/') || agent.includes('crios/')
        ? 'Chrome'
        : agent.includes('safari/')
          ? 'Safari'
          : 'Other';
  return { 'X-Monergy-Device-Class': device, 'X-Monergy-Client-Family': client };
}

export async function establishSession(
  tenantId: string,
  key: string,
  signal?: AbortSignal,
): Promise<TenantSession> {
  return read<TenantSession>('/identity-api/local/v1/tenant-sessions', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Monergy-Reference-Authentication': key.trim(),
      ...sessionClientHeaders(),
    },
    body: JSON.stringify({ tenantId }),
  });
}

// Session data stays in component memory. No credential/session is stored in a
// URL, browser storage, log or persisted user preference.
export class AccessApi {
  constructor(
    private readonly session: TenantSession,
    private readonly lifecycle?: {
      signal: AbortSignal;
      onFailure: (failure: AccessApiError) => void;
      onOperation: (id: string | null) => void;
    },
  ) {}
  private async guarded<T>(path: string, options: RequestInit): Promise<T> {
    const signal = this.lifecycle
      ? AbortSignal.any([this.lifecycle.signal, ...(options.signal ? [options.signal] : [])])
      : options.signal;
    try {
      if (this.lifecycle && Date.parse(this.session.expiresAt) <= Date.now())
        throw new AccessApiError(401, 'SESSION_EXPIRED');
      const result = await read<T>(path, { ...options, signal });
      // A superseded session cannot repopulate a remounted tenant view.
      signal?.throwIfAborted();
      return result;
    } catch (failure) {
      if (
        !this.lifecycle?.signal.aborted &&
        failure instanceof AccessApiError &&
        (failure.status === 401 ||
          (failure.status === 403 &&
            [
              'TENANT_ADMIN_REQUIRED',
              'ADVISOR_ROLE_REQUIRED',
              'PRODUCT_CUSTOMER_REQUIRED',
              'CUSTOMER_CASE_ACCESS_REQUIRED',
              'DSA_CASE_ACCESS_REQUIRED',
              'KYC_REVIEW_DENIED',
              'OPERATIONS_SUPPORT_REQUIRED',
              'AUTHORITY_ENDED',
            ].includes(failure.code)))
      )
        this.lifecycle?.onFailure(failure);
      throw failure;
    }
  }
  documentMonitoring<T>(path = '', signal?: AbortSignal): Promise<T> {
    return this.guarded<T>('/evidence-api/local/v1/administration/documents' + path, {
      headers: {
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      signal,
    });
  }
  classificationMonitoring<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.guarded<T>(
      '/classification-api/local/v1/administration/document-classifications' + path,
      {
        headers: {
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        signal,
      },
    );
  }
  documentOcr<T>(customerId: string, versionId: string, signal?: AbortSignal): Promise<T> {
    return this.guarded<T>(
      '/ocr-api/local/v1/customers/' +
        encodeURIComponent(customerId) +
        '/documents/' +
        encodeURIComponent(versionId) +
        '/ocr',
      {
        headers: {
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        signal,
      },
    );
  }
  classificationReviews<T>(
    path = '',
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>(
      '/classification-api/local/v1/administration/classification-reviews' + path,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      },
    );
  }
  processingAdministration<T>(
    path = '',
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/jobs-api/local/v1/administration/processing' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  }
  processingOperations<T>(
    path = '',
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/jobs-api/local/v1/operations/processing' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  }
  operationsContext<T>(signal?: AbortSignal): Promise<T> {
    return this.guarded<T>('/jobs-api/local/v1/operations/context', {
      headers: {
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      signal,
    });
  }
  customerAdministration<T>(
    path = '',
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/identity-api/local/v1/administration/customers' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  }
  forgetOperation(): void {
    this.lifecycle?.onOperation(null);
  }
  request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    const operation = /^administration\/imports\/([A-Za-z0-9-]+)\/(commit|process|cancel)$/.exec(
      path,
    );
    if (method === 'POST' && operation?.[1]) this.lifecycle?.onOperation(operation[1]);
    return this.guarded<T>('/access-api/v1/' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    }).then((value) => {
      if (
        operation &&
        value &&
        typeof value === 'object' &&
        'status' in value &&
        (value.status === 'Activated' || value.status === 'Cancelled')
      )
        this.forgetOperation();
      return value;
    });
  }
  case<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.guarded<T>('/case-api/local/v1/cases/' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  }
  owner<T>(owner: 'identity' | 'audit' | 'uat', path: string, signal?: AbortSignal): Promise<T> {
    return this.guarded<T>('/' + owner + '-api/' + path, {
      method: 'GET',
      signal,
      headers: {
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
    });
  }
  requestPersonaRecovery(
    email: string,
    signal?: AbortSignal,
  ): Promise<{ challengeId: string; expiresAt: string }> {
    return this.guarded('/identity-api/local/v1/persona-credentials/recovery/request', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
      },
      body: JSON.stringify({ tenantId: this.session.tenantId, email }),
    });
  }
  cancelPersonaInvitation<T>(actorId: string, signal?: AbortSignal): Promise<T> {
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(actorId))
      return Promise.reject(new AccessApiError(400, 'INVALID_ACTOR_ID'));
    return this.guarded<T>(
      '/identity-api/local/v1/administration/persona-invitations/' +
        encodeURIComponent(actorId) +
        '/cancel',
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: '{}',
      },
    );
  }
  sendPersonaInvitation<T>(actorId: string, signal?: AbortSignal): Promise<T> {
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(actorId))
      return Promise.reject(new AccessApiError(400, 'INVALID_ACTOR_ID'));
    return this.guarded<T>(
      '/identity-api/local/v1/administration/persona-invitations/' +
        encodeURIComponent(actorId) +
        '/send',
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: '{}',
      },
    );
  }
  createLocalWelcome<T>(actorId: string, signal?: AbortSignal): Promise<T> {
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(actorId))
      return Promise.reject(new AccessApiError(400, 'INVALID_ACTOR_ID'));
    return this.guarded<T>(
      '/uat-api/v1/administration/people/' + encodeURIComponent(actorId) + '/welcome',
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: '{}',
      },
    );
  }
  product<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.guarded<T>('/product-api/' + path, {
      method,
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  // Consent is a separate owner: its LOCAL endpoint enforces the authenticated
  // customer/owner relationship. The browser may not supply actor or tenant scope.
  selfAccountAgreements<T>(
    method: 'GET' | 'POST' = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/identity-api/local/v1/me/account-agreements', {
      method,
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  selfCustomerPan<T>(
    method: 'GET' | 'PUT' = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/identity-api/local/v1/me/pan', {
      method,
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  basicKyc<T>(
    path: string,
    method: 'GET' | 'POST' = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/identity-api/local/v1/basic-kyc/' + path, {
      method,
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  selfCustomerProfile<T>(
    method: 'GET' | 'PUT' = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/identity-api/local/v1/me/customer-profile', {
      method,
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  selfSessions<T>(after?: string, signal?: AbortSignal): Promise<T> {
    if (after !== undefined && !/^[0-9a-f]{64}$/.test(after))
      return Promise.reject(new AccessApiError(400, 'SESSION_CURSOR_INVALID'));
    return this.guarded<T>(
      '/identity-api/local/v1/me/sessions' + (after ? '?after=' + after : ''),
      {
        method: 'GET',
        signal,
        headers: {
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
      },
    );
  }
  revokeSelfSession<T>(
    operationId: string,
    sessionReference: string,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.guarded<T>('/identity-api/local/v1/me/sessions/revoke', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: JSON.stringify({ operationId, sessionReference }),
    });
  }
  googleDrive<T>(
    action: '' | 'authorize' | 'folders' | 'files' | 'folder' | 'import' | 'disconnect',
    body?: unknown,
    signal?: AbortSignal,
    page?: string,
  ): Promise<T> {
    return this.guarded<T>(
      '/connections-api/local/v1/google-drive' +
        (action ? '/' + action : '') +
        (page ? '?page=' + encodeURIComponent(page) : ''),
      {
        method: body === undefined ? 'GET' : 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
  }
  oneDrive<T>(
    action: '' | 'authorize' | 'folders' | 'files' | 'folder' | 'import' | 'disconnect',
    body?: unknown,
    signal?: AbortSignal,
    page?: string,
  ): Promise<T> {
    return this.guarded<T>(
      '/connections-api/local/v1/onedrive' +
        (action ? '/' + action : '') +
        (page ? '?page=' + encodeURIComponent(page) : ''),
      {
        method: body === undefined ? 'GET' : 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
  }
  connectionsOverview<T>(signal?: AbortSignal): Promise<T> {
    return this.guarded<T>('/connections-api/local/v1/connections', {
      method: 'GET',
      signal,
      headers: {
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
    });
  }
  customerConsent<T>(customerId: string, signal?: AbortSignal): Promise<T> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(customerId))
      return Promise.reject(new AccessApiError(400, 'INVALID_CUSTOMER_ID'));
    return this.guarded<T>(
      '/consent-api/local/v1/consents/customers/' + encodeURIComponent(customerId),
      {
        method: 'GET',
        signal,
        headers: {
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
      },
    );
  }
  customerSharing<T>(customerId: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(customerId))
      return Promise.reject(new AccessApiError(400, 'INVALID_CUSTOMER_ID'));
    return this.guarded<T>(
      '/consent-api/local/v1/consents/customers/' +
        encodeURIComponent(customerId) +
        (body === undefined ? '/sharing-options' : '/sharing'),
      {
        method: body === undefined ? 'GET' : 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
  }
  replaceCustomerSharing<T>(
    customerId: string,
    grantId: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(customerId) || !/^[A-Za-z0-9_-]{1,128}$/.test(grantId))
      return Promise.reject(new AccessApiError(400, 'INVALID_CONSENT'));
    return this.guarded<T>(
      '/consent-api/local/v1/consents/customers/' +
        encodeURIComponent(customerId) +
        '/grants/' +
        encodeURIComponent(grantId) +
        (body === undefined ? '/sharing-options' : '/replacement'),
      {
        method: body === undefined ? 'GET' : 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
  }
  // Consent Service verifies owner, tenant and current session on every mutation.
  // The revision is the freshly loaded Consent owner's optimistic-concurrency token.
  revokeCustomerConsent<T>(
    customerId: string,
    grantId: string,
    expectedVersion: number,
    requestId: string,
    signal?: AbortSignal,
  ): Promise<T> {
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(customerId) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(grantId) ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 1 ||
      !/^[a-f0-9]{32}$/.test(requestId)
    )
      return Promise.reject(new AccessApiError(400, 'INVALID_CONSENT_REVOCATION'));
    return this.guarded<T>(
      '/consent-api/local/v1/consents/customers/' +
        encodeURIComponent(customerId) +
        '/grants/' +
        encodeURIComponent(grantId),
      {
        method: 'DELETE',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Monergy-Tenant': this.session.tenantId,
          'X-Monergy-Session': this.session.authenticationContextId,
        },
        body: JSON.stringify({ requestId, expectedVersion }),
      },
    );
  }
  resourceDirectory(resourceType: string, signal?: AbortSignal): Promise<ResourceDirectory> {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(resourceType))
      return Promise.reject(new AccessApiError(400, 'INVALID_RESOURCE_TYPE'));
    return this.owner<ResourceDirectory>(
      'uat',
      'v1/resource-directory/' + encodeURIComponent(resourceType),
      signal,
    );
  }
  setup<T>(path: '' | '/activate', body: unknown): Promise<T> {
    return this.guarded<T>('/uat-api/v1/setup' + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Monergy-Tenant': this.session.tenantId,
        'X-Monergy-Session': this.session.authenticationContextId,
      },
      body: JSON.stringify(body),
    });
  }
  list(area: AccessArea, after?: string, signal?: AbortSignal): Promise<AccessPage> {
    return this.request<AccessPage>(
      'administration/' +
        area +
        '?limit=100' +
        (after ? '&after=' + encodeURIComponent(after) : ''),
      'GET',
      undefined,
      signal,
    );
  }
  async all(
    area: AccessArea,
    signal?: AbortSignal,
    expectedPolicyVersion?: number,
  ): Promise<AccessRecord[]> {
    const records: AccessRecord[] = [];
    let cursor: string | undefined;
    let revision: number | undefined = expectedPolicyVersion;
    do {
      const page = await this.list(area, cursor, signal);
      if (revision !== undefined && page.policyVersion !== revision)
        throw new AccessApiError(409, 'POLICY_VERSION_CONFLICT');
      revision = page.policyVersion;
      records.push(...page.items);
      cursor = page.nextCursor ?? undefined;
      if (records.length > 5000) throw new AccessApiError(400, 'SELECTION_TOO_LARGE');
    } while (cursor);
    return records;
  }
  async endSession(): Promise<void> {
    await read<boolean>('/identity-api/local/v1/tenant-sessions/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: this.session.tenantId,
        authenticationContextId: this.session.authenticationContextId,
      }),
    });
  }
}

export const displayError = (error: unknown): string =>
  error instanceof AccessApiError
    ? error.message
    : 'The connection was interrupted. Refresh to check the current state before retrying.';
export const recordId = (record: AccessRecord): string => record.id ?? record.actorId ?? '';
