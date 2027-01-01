export interface AssistanceCase {
  caseId: string;
  requestType: 'Financial assistance';
  state: 'Submitted' | 'Accepted';
  version: number;
  createdAt: string;
  acceptedAt: string | null;
  assignedToMe: boolean;
  dataDurability: 'Temporary data' | 'Durable test data';
  customerId: string | null;
  assignedActorId: string | null;
}

export interface AssistanceCaseEvent {
  eventId: string;
  action: 'Submitted' | 'Accepted';
  version: number;
  occurredAt: string;
}

export interface DsaProspect {
  prospectId: string;
  displayName: string;
  contactEmail: string;
  state:
    | 'Draft'
    | 'Invited'
    | 'PendingVerification'
    | 'SetupPending'
    | 'Active'
    | 'Cancelled'
    | 'Expired';
  version: number;
  createdAt: string;
  updatedAt: string;
  originatedByMe: boolean;
  dataDurability: 'Temporary data' | 'Durable test data';
  bindingPending?: boolean;
}

const identifier = (value: unknown, maximum = 128): value is string =>
  typeof value === 'string' &&
  value.length <= maximum &&
  /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value);
const date = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('CASE_OWNER_RESPONSE_INVALID');
  return value as Record<string, unknown>;
};

export function caseItem(value: unknown): AssistanceCase {
  const item = record(value);
  if (
    !identifier(item.caseId, 64) ||
    item.requestType !== 'Financial assistance' ||
    (item.state !== 'Submitted' && item.state !== 'Accepted') ||
    typeof item.version !== 'number' ||
    !Number.isSafeInteger(item.version) ||
    item.version < 1 ||
    !date(item.createdAt) ||
    !(item.acceptedAt === null || date(item.acceptedAt)) ||
    typeof item.assignedToMe !== 'boolean' ||
    !(item.customerId === null || identifier(item.customerId, 128)) ||
    !(item.assignedActorId === null || identifier(item.assignedActorId, 128)) ||
    (item.dataDurability !== 'Temporary data' && item.dataDurability !== 'Durable test data') ||
    (item.state === 'Submitted' && (item.acceptedAt !== null || item.assignedActorId !== null)) ||
    (item.state === 'Accepted' &&
      (item.acceptedAt === null || item.customerId === null || item.assignedActorId === null))
  )
    throw new Error('CASE_OWNER_RESPONSE_INVALID');
  return item as unknown as AssistanceCase;
}

export function casePage(value: unknown, tenant: string, actor: string): AssistanceCase[] {
  const page = record(value);
  if (
    page.tenantId !== tenant ||
    page.actorId !== actor ||
    !Array.isArray(page.items) ||
    page.items.length > 100
  )
    throw new Error('CASE_OWNER_RESPONSE_INVALID');
  const items = page.items.map(caseItem);
  if (new Set(items.map((item) => item.caseId)).size !== items.length)
    throw new Error('CASE_OWNER_RESPONSE_INVALID');
  return items;
}

export function prospectItem(value: unknown): DsaProspect {
  const item = record(value);
  const states = [
    'Draft',
    'Invited',
    'PendingVerification',
    'SetupPending',
    'Active',
    'Cancelled',
    'Expired',
  ];
  if (
    !identifier(item.prospectId, 64) ||
    typeof item.displayName !== 'string' ||
    !item.displayName.trim() ||
    item.displayName.length > 120 ||
    typeof item.contactEmail !== 'string' ||
    item.contactEmail.length > 320 ||
    !item.contactEmail.includes('@') ||
    !states.includes(String(item.state)) ||
    typeof item.version !== 'number' ||
    !Number.isSafeInteger(item.version) ||
    item.version < 1 ||
    !date(item.createdAt) ||
    !date(item.updatedAt) ||
    typeof item.originatedByMe !== 'boolean' ||
    !item.originatedByMe ||
    (item.bindingPending !== undefined && typeof item.bindingPending !== 'boolean') ||
    (item.dataDurability !== 'Temporary data' && item.dataDurability !== 'Durable test data')
  )
    throw new Error('PROSPECT_OWNER_RESPONSE_INVALID');
  return item as unknown as DsaProspect;
}

export function prospectPage(value: unknown, tenant: string, actor: string): DsaProspect[] {
  const page = record(value);
  if (
    page.tenantId !== tenant ||
    page.actorId !== actor ||
    !Array.isArray(page.items) ||
    page.items.length > 100
  )
    throw new Error('PROSPECT_OWNER_RESPONSE_INVALID');
  const items = page.items.map(prospectItem);
  if (new Set(items.map((item) => item.prospectId)).size !== items.length)
    throw new Error('PROSPECT_OWNER_RESPONSE_INVALID');
  return items;
}

export function caseHistory(value: unknown, caseId: string): AssistanceCaseEvent[] {
  const history = record(value);
  if (
    history.caseId !== caseId ||
    (history.dataDurability !== 'Temporary data' &&
      history.dataDurability !== 'Durable test data') ||
    !Array.isArray(history.events) ||
    history.events.length < 1 ||
    history.events.length > 10
  )
    throw new Error('CASE_HISTORY_INVALID');
  const events = history.events.map((raw) => {
    const event = record(raw);
    if (
      !/^[0-9a-f]{32}$/.test(String(event.eventId)) ||
      (event.action !== 'Submitted' && event.action !== 'Accepted') ||
      typeof event.version !== 'number' ||
      !Number.isSafeInteger(event.version) ||
      event.version < 1 ||
      !date(event.occurredAt)
    )
      throw new Error('CASE_HISTORY_INVALID');
    return event as unknown as AssistanceCaseEvent;
  });
  if (events.some((event, index) => event.version !== index + 1))
    throw new Error('CASE_HISTORY_INVALID');
  return events;
}

export const operationId = () => crypto.randomUUID().replaceAll('-', '');
export const displayDate = (value: string) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(value));
