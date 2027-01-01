import { FoundationProvider } from '@monergy/ui-foundation';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessApi, AccessApiError } from '../src/access/accessApi';
import { DocumentMonitoring } from '../src/access/DocumentMonitoring';
import type {
  ClassificationPage,
  DocumentMonitorPage,
  MonitoredDocument,
} from '../src/access/DocumentMonitoring';
const initial: MonitoredDocument = {
  tenantId: 'T001',
  documentId: 'document-one',
  documentVersionId: 'version-one',
  customerId: 'customer-one',
  version: 1,
  fileName: 'statement.pdf',
  contentType: 'application/pdf',
  contentLength: 100,
  receivedAt: '2026-10-01T10:00:00Z',
  registeredAt: '2026-10-01T10:00:00Z',
  scanStatus: 'VERIFIED_AT_INTAKE',
  scanEvidence: {
    contentSha256: 'a'.repeat(64),
    engineVersion: '1.4.6',
    databaseVersion: '27800',
    databaseDate: '2026-10-01T09:00:00Z',
    checkedAt: '2026-10-01T10:00:00Z',
  },
};
let doc: MonitoredDocument,
  calls: string[],
  fault: ((path: string) => unknown) | null,
  classFault: ((path: string) => unknown) | null;
const page = (items = [doc]): DocumentMonitorPage => ({
  tenantId: 'T001',
  items,
  nextCursor: null,
  matching: items.length,
  total: items.length,
  verifiedAtIntake: items.filter((x) => x.scanStatus === 'VERIFIED_AT_INTAKE').length,
  unrecorded: items.filter((x) => x.scanStatus === 'UNRECORDED').length,
});
const classifications = (): ClassificationPage => ({
  tenantId: 'T001',
  customerId: 'customer-one',
  documentVersionId: 'version-one',
  items: [
    {
      processingId: 'processing-one',
      state: 'Completed',
      failureCode: null,
      retryable: false,
      attempt: 1,
      updatedAt: '2026-10-01T10:01:00Z',
      detectedCategories: ['INCOME'],
    },
  ],
  nextCursor: null,
});
function api() {
  const value = new AccessApi({
    tenantId: 'T001',
    actorId: 'A900',
    authenticationContextId: 'admin-session',
    subjectVersion: 1,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  vi.spyOn(value, 'documentMonitoring').mockImplementation(async (path) => {
    await Promise.resolve();
    calls.push(path ?? '');
    const injected = fault?.(path ?? '');
    if (injected !== undefined) return injected;
    return path?.startsWith('/') ? doc : page();
  });
  vi.spyOn(value, 'classificationMonitoring').mockImplementation(async (path) => {
    await Promise.resolve();
    calls.push('class:' + path);
    const injected = classFault?.(path);
    if (injected !== undefined) return injected;
    return classifications();
  });
  vi.spyOn(value, 'customerAdministration').mockImplementation(async () => {
    await Promise.resolve();
    calls.push('labels:batch');
    return {
      tenantId: 'T001',
      items: [
        { customerId: 'customer-one', displayName: 'Aisha Khan', secondaryLabel: 'Customer' },
      ],
      unavailable: [],
    };
  });
  return value;
}
const view = (value: AccessApi, tenantId = 'T001', actorId = 'A900') => (
  <FoundationProvider>
    <DocumentMonitoring api={value} tenantId={tenantId} actorId={actorId} />
  </FoundationProvider>
);
async function inspect() {
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect document version-one' }));
  return await screen.findByText('Version reference');
}
beforeEach(() => {
  window.history.replaceState(null, '', '/access/documents');
  doc = { ...initial };
  calls = [];
  fault = null;
  classFault = null;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
it('shows named customer inventory, registered versions, scan coverage and metadata only', async () => {
  render(view(api()));
  expect(await screen.findByText('Aisha Khan')).toBeVisible();
  expect(screen.getByText(/1 registered versions.*1 verified at intake.*0 without/)).toBeVisible();
  expect(screen.getByText('statement.pdf')).toBeVisible();
  expect(
    screen.getByText(/Legacy versions without recorded organization provenance are excluded/),
  ).toBeVisible();
  expect(screen.queryByText(/Net worth|PAN|private-storage|999999/)).not.toBeInTheDocument();
});
it('shows historical intake scan proof without claiming a new scan', async () => {
  render(view(api()));
  await inspect();
  expect(screen.getByText(/Signature database 27800/)).toBeVisible();
  expect(screen.getByText(/not a new scan/)).toBeVisible();
  expect(screen.getByText('100 bytes')).toBeVisible();
});
it('keeps absent scan evidence unverified and never offers a scan bypass', async () => {
  doc = { ...doc, scanStatus: 'UNRECORDED', scanEvidence: null };
  render(view(api()));
  await inspect();
  expect(screen.getByText(/Administrators cannot bypass scanning/)).toBeVisible();
  expect(screen.getByText(/0 verified at intake.*1 without/)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /Force|Rescan|Mark clean/i }),
  ).not.toBeInTheDocument();
});
it('shows categories and processing history without financial figures', async () => {
  render(view(api()));
  await inspect();
  expect(await screen.findByText('Detected categories: INCOME')).toBeVisible();
  expect(screen.getByText(/Processing reference: processing-one/)).toBeVisible();
  expect(screen.queryByText('999999')).not.toBeInTheDocument();
});
it('links recovery to the exact document version and customer in Processing Status', async () => {
  render(view(api()));
  await inspect();
  expect(
    screen.getByRole('link', { name: 'Review processing and permitted recovery' }),
  ).toHaveAttribute(
    'href',
    '/access/processing?customerId=customer-one&documentVersionId=version-one',
  );
});
it('filters all versions of the inspected document through the authoritative owner', async () => {
  render(view(api()));
  await inspect();
  fireEvent.click(screen.getByRole('button', { name: 'All versions of this document' }));
  await waitFor(() => {
    expect(calls.some((x) => x === '?documentId=document-one')).toBe(true);
  });
});
it('searches literal file names and references through the owner', async () => {
  render(view(api()));
  await screen.findByText('statement.pdf');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find document' }), {
    target: { value: 'statement%' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search documents' }));
  await waitFor(() => {
    expect(calls.some((x) => x === '?search=statement%25')).toBe(true);
  });
});
it('filters scan evidence through the owner and clears the filters', async () => {
  render(view(api()));
  await screen.findByText('statement.pdf');
  doc = { ...doc, scanStatus: 'UNRECORDED', scanEvidence: null };
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Scan evidence filter' }));
  fireEvent.click(await screen.findByText('No recorded scan evidence'));
  await waitFor(() => {
    expect(calls.some((x) => x === '?scan=UNRECORDED')).toBe(true);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  await waitFor(() => {
    expect(calls.filter((x) => x === '').length).toBe(2);
  });
});
it('supports the selected customer entry from Customer Management', async () => {
  window.history.replaceState(null, '', '/access/documents?customerId=customer-one');
  render(view(api()));
  await screen.findByRole('button', { name: 'Inspect document version-one' });
  expect(calls).toContain('?customerId=customer-one');
});
it('rejects an invalid customer selection before any owner request', () => {
  window.history.replaceState(null, '', '/access/documents?customerId=bad%20id');
  render(view(api()));
  expect(screen.getByText('Invalid customer selection')).toBeVisible();
  expect(calls).toHaveLength(0);
});
it('shows a truthful empty inventory without fetching unnecessary labels', async () => {
  fault = () => page([]);
  const value = api();
  render(view(value));
  expect(await screen.findByText('No registered documents match this view')).toBeVisible();
  expect(calls.filter((x) => x.startsWith('labels:'))).toHaveLength(0);
});
it('keeps classification dependency failure explicit while confirmed inventory remains available', async () => {
  classFault = () => {
    throw new AccessApiError(503, 'CLASSIFICATION_UNAVAILABLE');
  };
  render(view(api()));
  await inspect();
  expect(await screen.findByText('Classification status unavailable')).toBeVisible();
  expect(screen.getAllByText('statement.pdf').length).toBeGreaterThan(0);
  expect(screen.queryByText('Detected categories: INCOME')).not.toBeInTheDocument();
});
it('does not invent processing success when no owner record exists', async () => {
  classFault = () => ({ ...classifications(), items: [] });
  render(view(api()));
  await inspect();
  expect(await screen.findByText(/No processing record is recorded/)).toBeVisible();
  expect(screen.queryByText(/Completed ·/)).not.toBeInTheDocument();
});
it('shows a failed unclassified extraction and safe recovery guidance', async () => {
  classFault = () => ({
    ...classifications(),
    items: [
      {
        ...classifications().items[0],
        state: 'Failed',
        failureCode: 'processing.document.unclassified',
        retryable: false,
        detectedCategories: [],
      },
    ],
  });
  render(view(api()));
  await inspect();
  expect(await screen.findByText(/Failure: processing.document.unclassified/)).toBeVisible();
  expect(screen.getByText('Detected categories: None recorded')).toBeVisible();
});
it.each(['tenant', 'duplicate', 'count', 'scan', 'cursor'])(
  'rejects a forged %s inventory response',
  async (mode) => {
    fault = () =>
      mode === 'tenant'
        ? { ...page(), tenantId: 'T002' }
        : mode === 'duplicate'
          ? page([doc, doc])
          : mode === 'count'
            ? { ...page(), total: 500 }
            : mode === 'scan'
              ? page([
                  {
                    ...doc,
                    scanEvidence: { ...initial.scanEvidence, engineVersion: 'bad' },
                  } as MonitoredDocument,
                ])
              : { ...page(), nextCursor: 'forged' };
    render(view(api()));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText('Aisha Khan')).not.toBeInTheDocument();
  },
);
it.each(['tenant', 'customer', 'version', 'category'])(
  'rejects a foreign or forged %s classification result',
  async (mode) => {
    classFault = () =>
      mode === 'tenant'
        ? { ...classifications(), tenantId: 'T002' }
        : mode === 'customer'
          ? { ...classifications(), customerId: 'other' }
          : mode === 'version'
            ? { ...classifications(), documentVersionId: 'other' }
            : {
                ...classifications(),
                items: [{ ...classifications().items[0], detectedCategories: ['PRIVATE_VALUE'] }],
              };
    render(view(api()));
    await inspect();
    expect(await screen.findByText('Classification status unavailable')).toBeVisible();
    expect(screen.queryByText('Detected categories: INCOME')).not.toBeInTheDocument();
  },
);
it('does not show classification metadata when fresh Evidence identity fails', async () => {
  fault = (path) => (path.startsWith('/') ? { ...doc, customerId: 'foreign' } : undefined);
  render(view(api()));
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect document version-one' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('Detected categories: INCOME')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'Review processing and permitted recovery' }),
  ).not.toBeInTheDocument();
});
it('discards late responses after switching administrator tenant', async () => {
  let finish: (value: DocumentMonitorPage) => void = () => undefined;
  fault = (path) =>
    path === ''
      ? new Promise<DocumentMonitorPage>((resolve) => {
          finish = resolve;
        })
      : undefined;
  const value = api();
  const mounted = render(view(value));
  await act(async () => {
    await Promise.resolve();
  });
  const old = finish;
  fault = () => new Promise(() => undefined);
  mounted.rerender(view(value, 'T002', 'A901'));
  await act(async () => {
    old(page());
    await Promise.resolve();
  });
  expect(screen.queryByText('Aisha Khan')).not.toBeInTheDocument();
});
it('uses a bounded exact cursor for the next document page', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    ...doc,
    documentVersionId: 'version-' + String(i).padStart(3, '0'),
  }));
  fault = (path) =>
    path === ''
      ? {
          ...page(rows),
          nextCursor: rows[49]?.documentVersionId,
          total: 51,
          matching: 51,
          verifiedAtIntake: 51,
        }
      : undefined;
  render(view(api()));
  const next = await screen.findByRole('button', { name: 'Next documents' });
  await waitFor(() => {
    expect(next).toBeEnabled();
  });
  fireEvent.click(next);
  await waitFor(() => {
    expect(calls).toContain('?after=version-049');
  });
});
it('pages classification records using the owner cursor without trusting caller state', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    ...classifications().items[0],
    processingId: 'processing-' + String(i).padStart(3, '0'),
  }));
  classFault = (path) =>
    path.includes('after=')
      ? { ...classifications(), items: [], nextCursor: null }
      : { ...classifications(), items: rows, nextCursor: rows[49]?.processingId };
  render(view(api()));
  await inspect();
  fireEvent.click(await screen.findByRole('button', { name: 'More processing records' }));
  await waitFor(() => {
    expect(calls.some((x) => x.includes('after=processing-049'))).toBe(true);
  });
  expect(await screen.findByText(/No processing record is recorded/)).toBeVisible();
});
