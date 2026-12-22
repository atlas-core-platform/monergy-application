import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Drawer, Input, Select, Space, Tag } from 'antd';
import type { AccessApi } from '../access/accessApi';
import { AccessApiError } from '../access/accessApi';
import {
  createPropertyRecord,
  getPropertyRecords,
  revisePropertyRecord,
  reviewPropertyOwnership,
  getPropertyRecordHistory,
} from './productApi';
import type {
  ProductFinancialFact,
  ProductPropertyDraft,
  ProductPropertyRecord,
  ProductPropertyRecordList,
  ProductPropertyRecordHistory,
  ProductPropertyOwnershipReview,
} from './productApi';

const numberFields = [
  ['purchaseValue', 'Purchase value'],
  ['currentValue', 'Current value'],
] as const;
const dateFields = [['valueAsOfDate', 'Value as of']] as const;
type FormValues = Record<string, string>;
interface Submission {
  operationId: string;
  property: ProductPropertyDraft;
  expectedRevision?: number;
}
interface Editor {
  api: AccessApi;
  open: boolean;
  values: FormValues;
  operationId: string;
  submission: Submission | null;
  original: ProductPropertyRecord | null;
  conflict?: boolean;
}
interface OwnershipEditor {
  api: AccessApi;
  record: ProductPropertyRecord;
  open: boolean;
  status?: 'OWNED' | 'DISPOSED';
  asOfDate: string;
  operationId: string;
  submission: ProductPropertyOwnershipReview | null;
  conflict?: boolean;
}
const money = (value: number, currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).format(value);
const terms = (record: ProductPropertyRecord) => record.property.propertyType;
const ownershipLabel = (record: ProductPropertyRecord) =>
  record.ownershipStatus === 'OWNED'
    ? 'Owned — customer reported'
    : record.ownershipStatus === 'DISPOSED'
      ? 'Disposed — customer reported'
      : 'Ownership not reviewed';

export default function PropertyRecordsExperience({
  api,
  facts,
  canRead,
  canCreate,
  onRecordsChanged,
}: {
  api: AccessApi;
  facts: ProductFinancialFact[];
  canRead: boolean;
  canCreate: boolean;
  onRecordsChanged?: () => void;
}) {
  const scope = useRef({ api, canRead, canCreate });
  useLayoutEffect(() => {
    scope.current = { api, canRead, canCreate };
  }, [api, canRead, canCreate]);
  const loadSequence = useRef(0);
  const activeLoad = useRef<AbortController | null>(null);
  const [loaded, setLoaded] = useState<{ api: AccessApi; list: ProductPropertyRecordList } | null>(
    null,
  );
  const [failure, setFailure] = useState<{ api: AccessApi; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState<{
    api: AccessApi;
    record: ProductPropertyRecord;
    ownershipReview: boolean;
  } | null>(null);
  const [ownershipEditor, setOwnershipEditor] = useState<OwnershipEditor | null>(null);
  const [ownershipError, setOwnershipError] = useState('');
  const [history, setHistory] = useState<{ api: AccessApi; record: ProductPropertyRecord } | null>(
    null,
  );
  const [selected, setSelected] = useState<{
    api: AccessApi;
    record: ProductPropertyRecord;
  } | null>(null);
  const load = useCallback(
    async (signal?: AbortSignal, afterId?: string) => {
      if (!canRead) return;
      const sequence = ++loadSequence.current;
      activeLoad.current?.abort();
      const controller = new AbortController();
      activeLoad.current = controller;
      const abort = () => {
        controller.abort();
      };
      signal?.addEventListener('abort', abort, { once: true });
      const active = () =>
        !signal?.aborted &&
        !controller.signal.aborted &&
        sequence === loadSequence.current &&
        scope.current.api === api &&
        scope.current.canRead;
      setLoading(true);
      setFailure(null);
      try {
        const list = await getPropertyRecords(api, controller.signal, afterId);
        if (
          !Array.isArray(list.items) ||
          list.items.length > 200 ||
          typeof list.hasMore !== 'boolean' ||
          (list.hasMore && list.items.length !== 200) ||
          new Set(list.items.map((x) => x.propertyRecordId)).size !== list.items.length ||
          list.items.some((x) => x.propertyRecordId === afterId)
        )
          throw new Error('Invalid record list');
        if (active()) {
          setLoaded({ api, list });
          onRecordsChanged?.();
        }
      } catch (error) {
        if (active()) {
          setLoaded(null);
          setFailure({
            api,
            text:
              error instanceof AccessApiError && error.status === 403
                ? 'Your current access does not include property records and their source documents.'
                : 'Property records are unavailable. Try again.',
          });
        }
      } finally {
        signal?.removeEventListener('abort', abort);
        if (active()) setLoading(false);
      }
    },
    [api, canRead, onRecordsChanged],
  );
  useEffect(() => {
    const controller = new AbortController();
    const start = window.setTimeout(() => {
      void load(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(start);
      controller.abort();
      activeLoad.current?.abort();
    };
  }, [load]);
  const current = editor?.api === api ? editor : null;
  const currentOwnership = ownershipEditor?.api === api ? ownershipEditor : null;
  const list = loaded?.api === api && canRead ? loaded.list : null;
  const source = facts.find(
    (fact) =>
      fact.financialFactId === current?.values.sourceFinancialFactId &&
      fact.revision === Number(current.values.sourceRevision) &&
      fact.factType === 'ASSET' &&
      fact.assetType === 'PROPERTY',
  );
  const valid =
    current &&
    (current.original ?? source) &&
    !current.conflict &&
    current.values.name?.trim() &&
    current.values.location?.trim() &&
    current.values.propertyType?.trim() &&
    numberFields.every(
      ([key]) =>
        current.values[key] !== undefined &&
        current.values[key] !== '' &&
        Number.isFinite(Number(current.values[key])),
    ) &&
    dateFields.every(([key]) => current.values[key]);
  const open = () => {
    setSaveError('');
    setSaved(null);
    if (current?.submission) setEditor({ ...current, open: true });
    else
      setEditor({
        api,
        open: true,
        values: {},
        operationId: crypto.randomUUID().replaceAll('-', ''),
        submission: null,
        original: null,
      });
  };
  const edit = (record: ProductPropertyRecord) => {
    if (current?.submission || saving) {
      if (current) setEditor({ ...current, open: true });
      return;
    }
    setSelected(null);
    setSaved(null);
    setSaveError('');
    setEditor({
      api,
      open: true,
      original: record,
      values: Object.fromEntries(
        Object.entries(record.property).map(([key, value]) => [key, String(value)]),
      ),
      operationId: crypto.randomUUID().replaceAll('-', ''),
      submission: null,
    });
  };
  const change = (key: string, value: string) => {
    if (current && !current.submission && !current.conflict && !saving)
      setEditor({ ...current, values: { ...current.values, [key]: value } });
  };
  const save = async () => {
    if (!current || !canRead || !canCreate || saving || (!current.submission && !valid)) return;
    const submission = current.submission ?? {
      operationId: current.operationId,
      ...(current.original ? { expectedRevision: current.original.revision } : {}),
      property: {
        name: current.values.name ?? '',
        location: current.values.location ?? '',
        propertyType: current.values.propertyType ?? '',
        purchaseValue: Number(current.values.purchaseValue),
        currentValue: Number(current.values.currentValue),
        valueAsOfDate: current.values.valueAsOfDate ?? '',
        sourceFinancialFactId:
          current.original?.property.sourceFinancialFactId ?? source?.financialFactId ?? '',
        sourceRevision: current.original?.property.sourceRevision ?? source?.revision ?? 0,
      },
    };
    setEditor({ ...current, submission });
    setSaving(true);
    setSaveError('');
    try {
      const record =
        current.original && submission.expectedRevision !== undefined
          ? await revisePropertyRecord(api, current.original.propertyRecordId, {
              ...submission,
              expectedRevision: submission.expectedRevision,
            })
          : await createPropertyRecord(api, submission);
      if (
        record.operationId !== submission.operationId ||
        record.property.sourceFinancialFactId !== submission.property.sourceFinancialFactId ||
        record.property.sourceRevision !== submission.property.sourceRevision ||
        !record.propertyRecordId ||
        (current.original &&
          (record.propertyRecordId !== current.original.propertyRecordId ||
            record.revision !== (submission.expectedRevision ?? 0) + 1 ||
            record.ownershipStatus !== current.original.ownershipStatus ||
            record.ownershipAsOfDate !== current.original.ownershipAsOfDate))
      )
        throw new Error('Invalid confirmation');
      if (scope.current.api !== api || !scope.current.canRead || !scope.current.canCreate) return;
      setSaved({ api, record, ownershipReview: false });
      setEditor((active) =>
        active?.api === api && active.operationId === current.operationId
          ? { ...current, open: false, submission: null }
          : active,
      );
      await load();
    } catch (error) {
      if (scope.current.api !== api || !scope.current.canRead || !scope.current.canCreate) return;
      const conflict =
        error instanceof AccessApiError && error.code === 'PROPERTY_REVISION_CONFLICT';
      setSaveError(
        conflict
          ? 'A newer version has been saved. Close this form, refresh property records and review that version before editing again.'
          : error instanceof AccessApiError && error.status === 400
            ? 'Check the required amounts, date, location and property type. Review and edit the form before saving again.'
            : 'The save has not been confirmed. Retry confirmation to check the same request before creating another record.',
      );
      if (conflict || (error instanceof AccessApiError && error.status === 400))
        setEditor((active) =>
          active?.api === api && active.operationId === current.operationId
            ? { ...current, submission: null, conflict }
            : active,
        );
    } finally {
      setSaving(false);
    }
  };
  const openOwnership = (record: ProductPropertyRecord) => {
    if (saving || current?.submission) return;
    setSaved(null);
    setOwnershipError('');
    if (current) setEditor({ ...current, open: false });
    if (currentOwnership?.submission) setOwnershipEditor({ ...currentOwnership, open: true });
    else
      setOwnershipEditor({
        api,
        record,
        open: true,
        asOfDate: '',
        operationId: crypto.randomUUID().replaceAll('-', ''),
        submission: null,
      });
  };
  const saveOwnership = async () => {
    if (
      !currentOwnership ||
      !canCreate ||
      saving ||
      current?.submission ||
      currentOwnership.conflict ||
      (!currentOwnership.submission && (!currentOwnership.status || !currentOwnership.asOfDate))
    )
      return;
    let submission = currentOwnership.submission;
    if (!submission) {
      if (!currentOwnership.status) return;
      submission = {
        operationId: currentOwnership.operationId,
        expectedRevision: currentOwnership.record.revision,
        status: currentOwnership.status,
        asOfDate: currentOwnership.asOfDate,
      };
    }
    setOwnershipEditor({ ...currentOwnership, submission });
    setSaving(true);
    setOwnershipError('');
    try {
      const record = await reviewPropertyOwnership(
        api,
        currentOwnership.record.propertyRecordId,
        submission,
      );
      if (
        record.propertyRecordId !== currentOwnership.record.propertyRecordId ||
        record.operationId !== submission.operationId ||
        record.revision !== submission.expectedRevision + 1 ||
        record.ownershipStatus !== submission.status ||
        record.ownershipAsOfDate !== submission.asOfDate ||
        record.property.sourceFinancialFactId !==
          currentOwnership.record.property.sourceFinancialFactId ||
        record.property.sourceRevision !== currentOwnership.record.property.sourceRevision
      )
        throw new Error('Invalid confirmation');
      setSaved({ api, record, ownershipReview: true });
      setOwnershipEditor((active) =>
        active?.api === api && active.operationId === currentOwnership.operationId
          ? { ...currentOwnership, open: false, submission: null }
          : active,
      );
      await load();
    } catch (error) {
      const conflict =
        error instanceof AccessApiError && error.code === 'PROPERTY_REVISION_CONFLICT';
      setOwnershipError(
        conflict
          ? 'A newer version has been saved. Close this form, refresh property records and review that version before changing ownership.'
          : error instanceof AccessApiError && error.status === 400
            ? 'Check the ownership and date. The date must follow the property value date and latest ownership review, and cannot be in the future.'
            : 'The ownership save has not been confirmed. Retry confirmation using the same request.',
      );
      if (conflict || (error instanceof AccessApiError && error.status === 400))
        setOwnershipEditor((active) =>
          active?.api === api && active.operationId === currentOwnership.operationId
            ? { ...currentOwnership, submission: null, conflict }
            : active,
        );
    } finally {
      setSaving(false);
    }
  };
  const visible = selected?.api === api && canRead ? selected.record : null;
  if (!canRead)
    return (
      <Alert
        type="info"
        title="Document access is required to view property records and their sources."
      />
    );
  return (
    <section aria-label="Property records" style={{ marginBlock: 24 }}>
      <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
        <h2>Property records</h2>
        <Button
          disabled={loading || saving}
          onClick={() => {
            void load();
          }}
        >
          Refresh property records
        </Button>
        {canCreate && (
          <Button
            onClick={open}
            disabled={
              Boolean(currentOwnership?.submission) ||
              saving ||
              (!current?.submission &&
                facts.every(
                  (fact) => !(fact.factType === 'ASSET' && fact.assetType === 'PROPERTY'),
                ))
            }
          >
            {current?.submission ? 'Continue save confirmation' : 'Add property record'}
          </Button>
        )}
      </Space>
      {canCreate && currentOwnership?.submission && (
        <Button
          onClick={() => {
            setOwnershipEditor({ ...currentOwnership, open: true });
          }}
        >
          Continue property ownership confirmation
        </Button>
      )}
      <p>
        Record the property details, values and ownership state you have reviewed. Source figures
        stay separate. Ownership and valuations are customer reported; these records do not verify
        title, calculate sale proceeds or provide advice.
      </p>
      {saved?.api === api && (
        <Alert
          type="success"
          title={
            (saved.ownershipReview ? 'Property ownership saved: ' : 'Property record saved: ') +
            saved.record.property.name
          }
        />
      )}
      {failure?.api === api && (
        <Alert
          type="error"
          title={failure.text}
          action={
            <Button
              onClick={() => {
                void load();
              }}
            >
              Retry property records
            </Button>
          }
        />
      )}
      {loading && <p role="status">Loading property records…</p>}
      {list?.items.length === 0 && (
        <p>
          No property records added yet. Review an property source figure in Documents, then add the
          holding and values here.
        </p>
      )}
      {list?.hasMore && (
        <Button
          disabled={loading || saving}
          onClick={() => {
            void load(undefined, list.items.at(-1)?.propertyRecordId);
          }}
        >
          Earlier property records
        </Button>
      )}
      {list && (
        <p>
          Showing {list.items.length} property records on this page. Refresh returns to the newest
          records.
        </p>
      )}
      {list?.items.map((record) => (
        <Card key={record.propertyRecordId} size="small" style={{ marginBlock: 12 }}>
          <Space wrap>
            <strong>{record.property.name}</strong>
            <Tag>Customer reviewed</Tag>
            <Tag>{ownershipLabel(record)}</Tag>
            <span>
              {record.property.location} · {terms(record)}
            </span>
          </Space>
          {record.ownershipAsOfDate && <p>Ownership status as of {record.ownershipAsOfDate}</p>}
          <p>
            Current value: {money(record.property.currentValue, record.currency)} · as of{' '}
            {record.property.valueAsOfDate}
          </p>
          <Button
            onClick={() => {
              setSelected({ api, record });
            }}
          >
            View property record: {record.property.name}
          </Button>
          {canCreate && (
            <Button
              disabled={
                saving || Boolean(current?.submission) || Boolean(currentOwnership?.submission)
              }
              onClick={() => {
                edit(record);
              }}
            >
              Edit property record: {record.property.name}
            </Button>
          )}
          {canCreate && (
            <Button
              disabled={
                saving || Boolean(current?.submission) || Boolean(currentOwnership?.submission)
              }
              onClick={() => {
                openOwnership(record);
              }}
            >
              Review property ownership: {record.property.name}
            </Button>
          )}
          <Button
            onClick={() => {
              setHistory({ api, record });
            }}
          >
            View property history: {record.property.name}
          </Button>
        </Card>
      ))}
      <Drawer
        title={current?.original ? 'Edit property record' : 'Add property record'}
        open={Boolean(current?.open && canCreate)}
        onClose={() => {
          if (current) setEditor({ ...current, open: false });
        }}
        size={560}
        closable={!saving}
        mask={{ closable: !saving }}
        destroyOnHidden
      >
        {current?.original && (
          <Alert
            type="info"
            title={
              'Editing version ' +
              String(current.original.revision) +
              ' · ' +
              current.original.currency +
              ' · Source revision ' +
              String(current.original.property.sourceRevision)
            }
            description="Corrections retain the original source and currency. Every saved version remains in history."
          />
        )}
        <p>
          Choose an exact reviewed property source. Enter a location summary, property type and both
          values explicitly. The source amount is not used to fill either value.
        </p>
        {saveError && <Alert type="error" title={saveError} />}
        <fieldset
          disabled={saving || Boolean(current?.submission) || current?.conflict}
          style={{ border: 0, padding: 0 }}
        >
          {!current?.original && (
            <>
              <label htmlFor="property-source">Reviewed property source</label>
              <Select
                id="property-source"
                aria-label="Reviewed property source"
                style={{ width: '100%', marginBottom: 16 }}
                disabled={saving || Boolean(current?.submission)}
                value={source ? current?.values.sourceSelection : undefined}
                placeholder="Choose reviewed property source"
                options={facts
                  .filter((fact) => fact.factType === 'ASSET' && fact.assetType === 'PROPERTY')
                  .map((fact) => ({
                    value: fact.financialFactId + '@' + String(fact.revision),
                    label:
                      fact.label +
                      ' · ' +
                      money(fact.value, fact.currency) +
                      ' · ' +
                      fact.effectiveDate,
                  }))}
                onChange={(value: string) => {
                  const chosen = facts.find(
                    (fact) => fact.financialFactId + '@' + String(fact.revision) === value,
                  );
                  if (current && chosen && !current.submission)
                    setEditor({
                      ...current,
                      values: {
                        ...current.values,
                        sourceSelection: value,
                        sourceFinancialFactId: chosen.financialFactId,
                        sourceRevision: String(chosen.revision),
                      },
                    });
                }}
              />
              {current?.values.sourceFinancialFactId && !source && (
                <Alert
                  type="warning"
                  title="The source revision has changed. Select it again and review the terms."
                />
              )}
              {source && (
                <Alert
                  type="info"
                  title={
                    'Source figure: ' + source.label + ' · ' + money(source.value, source.currency)
                  }
                  description={
                    'Currency: ' +
                    source.currency +
                    ' · Source revision ' +
                    String(source.revision) +
                    '. Enter purchase and current values separately.'
                  }
                />
              )}
            </>
          )}
          {(['name', 'location', 'propertyType'] as const).map((key) => (
            <div key={key} style={{ marginBlock: 14 }}>
              <label htmlFor={'property-' + key}>
                {key === 'name'
                  ? 'Property name'
                  : key === 'location'
                    ? 'Location summary'
                    : 'Property type'}
              </label>
              <Input
                id={'property-' + key}
                maxLength={120}
                value={current?.values[key] ?? ''}
                onChange={(event) => {
                  change(key, event.target.value);
                }}
              />
            </div>
          ))}
          {numberFields.map(([key, label]) => (
            <div key={key} style={{ marginBlock: 14 }}>
              <label htmlFor={'property-' + key}>{label}</label>
              <Input
                id={'property-' + key}
                type="number"
                min={0}
                max={999999999999999}
                step={0.01}
                value={current?.values[key] ?? ''}
                onChange={(event) => {
                  change(key, event.target.value);
                }}
              />
            </div>
          ))}
          {dateFields.map(([key, label]) => (
            <div key={key} style={{ marginBlock: 14 }}>
              <label htmlFor={'property-' + key}>{label}</label>
              <Input
                id={'property-' + key}
                type="date"
                value={current?.values[key] ?? ''}
                onChange={(event) => {
                  change(key, event.target.value);
                }}
              />
            </div>
          ))}
        </fieldset>
        <p>
          Saving records your review and the exact source revision. It does not verify ownership or
          legal title, ownership or current market value.
        </p>
        <Button
          type="primary"
          loading={saving}
          disabled={
            !canCreate || Boolean(currentOwnership?.submission) || (!current?.submission && !valid)
          }
          onClick={() => {
            void save();
          }}
        >
          {current?.submission
            ? 'Retry save confirmation'
            : current?.original
              ? 'Save reviewed corrections'
              : 'Save reviewed property record'}
        </Button>
      </Drawer>
      <Drawer
        title="Review property ownership"
        open={Boolean(currentOwnership?.open && canCreate)}
        onClose={() => {
          if (currentOwnership) setOwnershipEditor({ ...currentOwnership, open: false });
        }}
        size={480}
        closable={!saving}
        mask={{ closable: !saving }}
        destroyOnHidden
      >
        {currentOwnership && (
          <>
            <h2>{currentOwnership.record.property.name}</h2>
            <p>
              {ownershipLabel(currentOwnership.record)} · Record version{' '}
              {currentOwnership.record.revision}
            </p>
            <p>
              Report the ownership state you reviewed and its effective date. This is the customer's
              statement; it does not verify legal title, registration, liens, sale proceeds, tax or
              professional value.
            </p>
            <p>
              Property value:{' '}
              {money(
                currentOwnership.record.property.currentValue,
                currentOwnership.record.currency,
              )}{' '}
              as of {currentOwnership.record.property.valueAsOfDate}
            </p>
            {ownershipError && <Alert type="error" title={ownershipError} />}
            <label htmlFor="property-ownership-status">Ownership status</label>
            <Select
              id="property-ownership-status"
              aria-label="Ownership status"
              style={{ width: '100%', marginBlock: 12 }}
              disabled={
                saving || Boolean(currentOwnership.submission) || Boolean(currentOwnership.conflict)
              }
              value={currentOwnership.status}
              options={[
                {
                  value: 'OWNED',
                  label:
                    currentOwnership.record.ownershipStatus === 'DISPOSED'
                      ? 'Owned — restore record'
                      : 'Owned',
                },
                { value: 'DISPOSED', label: 'Disposed' },
              ]}
              onChange={(status: 'OWNED' | 'DISPOSED') => {
                setOwnershipEditor({ ...currentOwnership, status });
              }}
            />
            <label htmlFor="property-ownership-date">Ownership as of</label>
            <Input
              id="property-ownership-date"
              type="date"
              style={{ marginBlock: 12 }}
              value={currentOwnership.asOfDate}
              disabled={
                saving || Boolean(currentOwnership.submission) || Boolean(currentOwnership.conflict)
              }
              onChange={(event) => {
                setOwnershipEditor({ ...currentOwnership, asOfDate: event.target.value });
              }}
            />
            {currentOwnership.status === 'OWNED' &&
              currentOwnership.record.ownershipStatus === 'DISPOSED' && (
                <Alert
                  type="info"
                  title="This will restore the record as customer reported owned. The earlier disposed version stays in history."
                />
              )}
            <Button
              type="primary"
              loading={saving}
              disabled={
                !canCreate ||
                Boolean(currentOwnership.conflict) ||
                (!currentOwnership.submission &&
                  (!currentOwnership.status || !currentOwnership.asOfDate))
              }
              onClick={() => {
                void saveOwnership();
              }}
            >
              {currentOwnership.submission
                ? 'Retry ownership confirmation'
                : 'Save reviewed ownership'}
            </Button>
          </>
        )}
      </Drawer>
      <Drawer
        title="Property record details"
        open={Boolean(visible)}
        onClose={() => {
          setSelected(null);
        }}
        size={560}
        destroyOnHidden
      >
        {visible && (
          <>
            <h2>{visible.property.name}</h2>
            <Tag>Customer reviewed</Tag>
            <dl>
              <dt>Customer-reported ownership</dt>
              <dd>
                {ownershipLabel(visible)}
                {visible.ownershipAsOfDate ? ' as of ' + visible.ownershipAsOfDate : ''}
              </dd>
              <dt>Location summary</dt>
              <dd>{visible.property.location}</dd>
              <dt>Property type</dt>
              <dd>{terms(visible)}</dd>
              <dt>Currency</dt>
              <dd>{visible.currency}</dd>
              <dt>Purchase value</dt>
              <dd>{money(visible.property.purchaseValue, visible.currency)}</dd>
              <dt>Current value</dt>
              <dd>
                {money(visible.property.currentValue, visible.currency)} as of{' '}
                {visible.property.valueAsOfDate}
              </dd>
              <dt>Record version</dt>
              <dd>{visible.revision}</dd>
              <dt>Source revision</dt>
              <dd>{visible.property.sourceRevision}</dd>
              <dt>Recorded</dt>
              <dd>{visible.recordedAt}</dd>
            </dl>
            <a
              href={'/finances?fact=' + encodeURIComponent(visible.property.sourceFinancialFactId)}
            >
              View exact property source history
            </a>
            <p>
              Values and ownership status were entered and reviewed by the customer. Legal title,
              registration, liens, sale proceeds and current valuation have not been independently
              verified.
            </p>
          </>
        )}
      </Drawer>
      <Drawer
        title="Property record history"
        open={history?.api === api}
        onClose={() => {
          setHistory(null);
        }}
        size={560}
        destroyOnHidden
      >
        {history?.api === api && (
          <PropertyHistory
            key={history.record.propertyRecordId}
            api={api}
            record={history.record}
          />
        )}
      </Drawer>
    </section>
  );
}

function PropertyHistory({ api, record }: { api: AccessApi; record: ProductPropertyRecord }) {
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const [page, setPage] = useState<ProductPropertyRecordHistory | null>(null);
  const [failure, setFailure] = useState(false);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState<ProductPropertyRecord | null>(null);
  const load = useCallback(
    async (before?: number, signal?: AbortSignal) => {
      const generation = ++sequence.current;
      controller.current?.abort();
      const pending = new AbortController();
      controller.current = pending;
      const abort = () => {
        pending.abort();
      };
      signal?.addEventListener('abort', abort, { once: true });
      const active = () =>
        !signal?.aborted && !pending.signal.aborted && generation === sequence.current;
      setLoading(true);
      setFailure(false);
      setPage(null);
      setVersion(null);
      try {
        const value = await getPropertyRecordHistory(
          api,
          record.propertyRecordId,
          before,
          pending.signal,
        );
        if (
          !Array.isArray(value.items) ||
          value.items.length > 50 ||
          value.items.some(
            (item) =>
              item.propertyRecordId !== record.propertyRecordId ||
              item.customerId !== record.customerId ||
              !Number.isInteger(item.revision) ||
              item.revision < 1 ||
              item.currency !== record.currency ||
              item.sourceProvenanceId !== record.sourceProvenanceId ||
              item.documentVersionId !== record.documentVersionId ||
              item.evidenceId !== record.evidenceId ||
              item.property.sourceFinancialFactId !== record.property.sourceFinancialFactId ||
              item.property.sourceRevision !== record.property.sourceRevision,
          )
        )
          throw new Error('Invalid history');
        if (active()) setPage(value);
      } catch {
        if (active()) setFailure(true);
      } finally {
        signal?.removeEventListener('abort', abort);
        if (active()) setLoading(false);
      }
    },
    [api, record],
  );
  useEffect(() => {
    const initial = new AbortController();
    const start = window.setTimeout(() => {
      void load(undefined, initial.signal);
    }, 0);
    return () => {
      window.clearTimeout(start);
      initial.abort();
      controller.current?.abort();
    };
  }, [load]);
  return (
    <section aria-label="Reviewed property change history">
      <h2>{record.property.name}</h2>
      <p>
        Each saved version retains its reviewed values, customer-reported ownership and original
        source. This history does not verify legal title, registration, liens, sale proceeds or
        professional valuations.
      </p>
      {loading && <p role="status">Loading property history…</p>}
      {failure && (
        <Alert
          type="error"
          title="Property history is unavailable."
          action={
            <Button
              onClick={() => {
                void load();
              }}
            >
              Retry property history
            </Button>
          }
        />
      )}
      {page?.items.map((item) => (
        <Card key={item.revision} size="small" style={{ marginBlock: 12 }}>
          <strong>Version {item.revision}</strong>
          <p>
            {item.property.name} · {item.property.location} ·{' '}
            {money(item.property.currentValue, item.currency)} as of {item.property.valueAsOfDate}
          </p>
          <p>
            {ownershipLabel(item)}
            {item.ownershipAsOfDate ? ' as of ' + item.ownershipAsOfDate : ''}
          </p>
          <p>Reviewed {item.recordedAt}</p>
          <Button
            onClick={() => {
              setVersion(item);
            }}
          >
            View version {item.revision}
          </Button>
        </Card>
      ))}
      {page?.hasMore && page.nextBeforeRevision !== null && (
        <Button
          disabled={loading}
          onClick={() => {
            void load(page.nextBeforeRevision ?? undefined);
          }}
        >
          Earlier versions
        </Button>
      )}
      {page && (
        <Button
          disabled={loading}
          onClick={() => {
            void load();
          }}
        >
          Latest versions
        </Button>
      )}
      {version && (
        <section aria-label={'Saved property version ' + String(version.revision)}>
          <h3>Saved version {version.revision}</h3>
          <dl>
            <dt>Property name</dt>
            <dd>{version.property.name}</dd>
            <dt>Location summary</dt>
            <dd>{version.property.location}</dd>
            <dt>Property type</dt>
            <dd>{terms(version)}</dd>
            <dt>Customer-reported ownership</dt>
            <dd>
              {ownershipLabel(version)}
              {version.ownershipAsOfDate ? ' as of ' + version.ownershipAsOfDate : ''}
            </dd>
            <dt>Currency</dt>
            <dd>{version.currency}</dd>
            <dt>Purchase value</dt>
            <dd>{money(version.property.purchaseValue, version.currency)}</dd>
            <dt>Current value</dt>
            <dd>
              {money(version.property.currentValue, version.currency)} as of{' '}
              {version.property.valueAsOfDate}
            </dd>
            <dt>Source revision</dt>
            <dd>{version.property.sourceRevision}</dd>
          </dl>
          <a href={'/finances?fact=' + encodeURIComponent(version.property.sourceFinancialFactId)}>
            View exact property source history
          </a>
        </section>
      )}
    </section>
  );
}
