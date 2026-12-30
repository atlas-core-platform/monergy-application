import { Alert, Button, Card, Checkbox, Select, Space } from 'antd';
import { useState } from 'react';
import type { AccessApi } from '../access/accessApi';

interface Binding {
  prospectId: string;
  bindingId: string;
  actorId: string;
  displayName: string;
  state: string;
}

function validRows(value: unknown): value is Binding[] {
  return (
    Array.isArray(value) &&
    value.every((r: unknown) => {
      if (!r || typeof r !== 'object') return false;
      const v = r as Partial<Binding>;
      return (
        typeof v.prospectId === 'string' &&
        /^prospect-[0-9a-f]{24}$/.test(v.prospectId) &&
        typeof v.bindingId === 'string' &&
        (v.bindingId === '' || /^[0-9a-f]{32}$/.test(v.bindingId)) &&
        typeof v.actorId === 'string' &&
        typeof v.displayName === 'string' &&
        typeof v.state === 'string' &&
        [
          'Draft',
          'Invited',
          'PendingVerification',
          'SetupPending',
          'Active',
          'Cancelled',
          'Expired',
        ].includes(v.state)
      );
    })
  );
}

export function ProspectHandoffPanel({
  api,
  administrator = false,
}: {
  api: AccessApi;
  administrator?: boolean;
}) {
  const [rows, setRows] = useState<Binding[] | null>(null);
  const [members, setMembers] = useState<{ actorId: string; normalizedEmail: string }[]>([]);
  const [prospect, setProspect] = useState('');
  const [actor, setActor] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [confirmedBinding, setConfirmedBinding] = useState('');
  const [operation, setOperation] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function load() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.case<unknown>(
        'prospect-handoff/' + (administrator ? 'administration' : 'mine'),
      );
      if (!validRows(result)) throw new Error('Invalid response');
      if (administrator) {
        interface Page<T> {
          policyVersion: number;
          items: T[];
          nextCursor: string | null;
        }
        interface Role {
          id: string;
          code: string;
        }
        interface Member {
          actorId: string;
          normalizedEmail: string;
          status: string;
          businessRoleId: string | null;
          tenantAdmin: boolean;
        }
        async function pages<T>(entity: string): Promise<T[]> {
          const items: T[] = [];
          let cursor: string | null = null;
          let version: number | null = null;
          for (let i = 0; i < 100; i++) {
            const p: Page<T> = await api.request<Page<T>>(
              'administration/' +
                entity +
                '?limit=100' +
                (cursor ? '&after=' + encodeURIComponent(cursor) : ''),
            );
            if (
              !Number.isSafeInteger(p.policyVersion) ||
              (version !== null && version !== p.policyVersion) ||
              !Array.isArray(p.items) ||
              p.items.length > 100
            )
              throw new Error('Directory changed');
            version = p.policyVersion;
            items.push(...p.items);
            if (p.nextCursor === null) return items;
            if (p.items.length !== 100 || !p.nextCursor || p.nextCursor === cursor)
              throw new Error('Invalid cursor');
            cursor = p.nextCursor;
          }
          throw new Error('Directory too large');
        }
        const [roles, people] = await Promise.all([pages<Role>('roles'), pages<Member>('members')]);
        const ids = new Set(roles.filter((r) => r.code === 'customer').map((r) => r.id));
        setMembers(
          people.filter(
            (m) =>
              m.status === 'Active' &&
              !m.tenantAdmin &&
              m.businessRoleId !== null &&
              ids.has(m.businessRoleId),
          ),
        );
      }
      setRows(result);
      setOperation('');
      setProspect('');
      setActor('');
      setConfirmed(false);
      setConfirmedBinding('');
    } catch {
      setError('The prospect handoff could not be verified. Refresh and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function bind() {
    if (!prospect || !actor || !confirmed || busy) return;
    const id = operation || crypto.randomUUID().replaceAll('-', '');
    setOperation(id);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.case<Binding>(
        'prospect-handoff/administration/' + encodeURIComponent(prospect),
        'POST',
        { operationId: id, actorId: actor },
      );
      if (
        !validRows([result]) ||
        result.prospectId !== prospect ||
        result.actorId !== actor ||
        !result.bindingId
      )
        throw new Error('Invalid receipt');
      setRows((previous) => previous?.map((r) => (r.prospectId === prospect ? result : r)) ?? null);
      setNotice('Binding recorded. The Customer must confirm with verified-recipient evidence.');
      setProspect('');
      setActor('');
      setConfirmed(false);
      setOperation('');
    } catch {
      setError('Binding was not confirmed. Refresh before retrying the same request.');
    } finally {
      setBusy(false);
    }
  }

  async function confirm(row: Binding) {
    if (confirmedBinding !== row.bindingId || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.case<Binding>(
        'prospect-handoff/' +
          encodeURIComponent(row.prospectId) +
          '/' +
          encodeURIComponent(row.bindingId) +
          '/confirm',
        'POST',
        {},
      );
      if (
        !validRows([result]) ||
        result.prospectId !== row.prospectId ||
        result.bindingId !== row.bindingId ||
        result.actorId !== row.actorId ||
        result.state !== 'Active'
      )
        throw new Error('Invalid receipt');
      setRows(
        (previous) => previous?.map((r) => (r.prospectId === row.prospectId ? result : r)) ?? null,
      );
      setConfirmedBinding('');
      setNotice('Your prospect handoff is confirmed.');
    } catch {
      setError(
        'Confirmation was not completed. Use the supported recipient verification flow, then retry. Your administrator must have linked your Customer record.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      className="mt-4"
      title={administrator ? 'DSA prospect handoff' : 'Prospect handoff confirmation'}
    >
      <Button
        loading={busy}
        onClick={() => {
          void load();
        }}
      >
        Refresh handoffs
      </Button>
      {error && <Alert className="mt-3" type="error" title={error} />}
      {notice && <Alert className="mt-3" type="success" title={notice} />}
      {administrator && rows && (
        <Space orientation="vertical" className="mt-3" style={{ width: '100%' }}>
          <Select
            aria-label="Prospect to bind"
            style={{ width: '100%' }}
            placeholder="Select an unbound prospect"
            value={prospect || undefined}
            disabled={busy || !!operation}
            onChange={(v) => {
              setProspect(v);
              setConfirmed(false);
            }}
            options={rows
              .filter((r) => r.state === 'Draft' && !r.bindingId)
              .map((r) => ({
                value: r.prospectId,
                label: r.displayName + ' (' + r.prospectId + ')',
              }))}
          />
          <Select
            aria-label="Customer identity to bind"
            style={{ width: '100%' }}
            placeholder="Select a Customer identity"
            value={actor || undefined}
            disabled={busy || !!operation}
            onChange={(v) => {
              setActor(v);
              setConfirmed(false);
            }}
            options={members.map((m) => ({
              value: m.actorId,
              label: m.normalizedEmail + ' (' + m.actorId + ')',
            }))}
          />
          <Checkbox
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
            }}
          >
            I intend to bind this specific prospect to this Customer identity for their
            confirmation.
          </Checkbox>
          <Button
            type="primary"
            disabled={!prospect || !actor || !confirmed || busy}
            onClick={() => {
              void bind();
            }}
          >
            Record binding
          </Button>
        </Space>
      )}
      {!administrator && rows && (
        <>
          <p>
            Confirm only a prospect you recognize. This does not share financial information or
            grant Consent.
          </p>
          {rows
            .filter((r) => r.state === 'Draft' && !!r.bindingId)
            .map((r) => (
              <p key={r.bindingId}>
                {r.displayName} ({r.prospectId}){' '}
                <Checkbox
                  checked={confirmedBinding === r.bindingId}
                  onChange={(e) => {
                    setConfirmedBinding(e.target.checked ? r.bindingId : '');
                  }}
                >
                  This prospect belongs to me
                </Checkbox>
                <Button
                  disabled={confirmedBinding !== r.bindingId || busy}
                  onClick={() => {
                    void confirm(r);
                  }}
                >
                  Confirm this prospect
                </Button>
              </p>
            ))}
          {!rows.some((r) => r.state === 'Draft' && !!r.bindingId) && (
            <p>No pending handoffs were found.</p>
          )}
        </>
      )}
    </Card>
  );
}
