import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { connectProductWorkspace } from './product-session-fixture';

test('toolchain shell starts and its dialog is keyboard operable', async ({ page }) => {
  await page.goto('/foundation');
  await expect(page.getByRole('heading', { name: 'Monergy frontend foundation' })).toBeVisible();
  await expect(page.getByText('ACCEPTED · SIMULATOR')).toBeVisible();

  const trigger = page.getByRole('button', { name: 'View toolchain evidence' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'D02 frontend evidence' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'D02 frontend evidence' })).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('VS-02 reference flow preserves the authority boundary end to end', async ({ page }) => {
  await page.route('**/local-ci/vs02/reference-runs', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        runId: 'run-e2e-001',
        processingState: 'COMPLETED',
        evidenceId: 'evidence-e2e-001',
        documentVersionId: 'document-version-e2e-001',
        observations: [
          {
            sourceFactId: 'source-fact-e2e-001',
            label: 'Salary',
            candidateValue: 125000,
            currency: 'INR',
            confidence: 0.98,
            sourceLocation: 'page:1',
          },
        ],
        financialFacts: [
          {
            financialFactId: 'financial-fact-e2e-001',
            label: 'Salary',
            value: 125000,
            currency: 'INR',
            revision: 1,
            financialProvenanceId: 'provenance-e2e-001',
          },
        ],
        auditRecordCount: 5,
        correlationId: 'correlation-e2e-001',
      }),
    });
  });

  await page.goto('/vs02');
  await expect(page.getByRole('heading', { name: 'Evidence to financial truth' })).toBeVisible();
  await expect(page.getByText('REFERENCE · LOCAL / CI ONLY')).toBeVisible();
  await page.getByRole('button', { name: 'Run reference flow' }).focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('status')).toContainText('Reference flow completed.');
  await expect(page.getByText('NOT AUTHORITATIVE FINANCIAL TRUTH')).toBeVisible();
  await expect(page.getByText('AUTHORITATIVE', { exact: true })).toBeVisible();
  await expect(page.getByText('provenance-e2e-001')).toBeVisible();
});

test('D07 authorized search exposes owner-selected derived provenance without frontend filtering', async ({
  page,
}) => {
  const requests: unknown[] = [];
  await page.route('**/product-api/v1/search', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers()['x-monergy-tenant']).toBe('T001');
    expect(route.request().headers()['x-monergy-session']).toBe('browser-product-session');
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        query: 'salary',
        matchMode: 'Lexical',
        items: [
          {
            searchRecordId: 'document-e2e-1',
            resultType: 'Document',
            title: 'Owner-selected evidence',
            summary: 'Reference evidence metadata',
            authoritativeOwner: 'Evidence Service',
            representationState: 'DERIVED_REBUILDABLE',
            score: 1,
            source: {
              sourceObjectType: 'DocumentVersion',
              sourceObjectId: 'version-e2e-1',
              sourceReferenceId: 'evidence-e2e-1',
              provenanceReferenceId: 'provenance-e2e-1',
              calculationLineageReferenceId: null,
            },
          },
        ],
      },
    });
  });
  await connectProductWorkspace(page, '/search', {
    capabilities: ['search.query.execute', 'evidence.document.read'],
  });
  await expect(
    page.getByRole('heading', { name: 'Find information already in your Monergy workspace.' }),
  ).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Financial information' })).toBeDisabled();
  await page.getByLabel('Search query').fill('salary');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('heading', { name: '1 result for “salary”' })).toBeVisible();
  await expect(page.getByText('Lexical · current authorized sources')).toBeVisible();
  await expect(page.getByText('Owner-selected evidence')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open document' })).toHaveAttribute(
    'href',
    '/evidence?version=version-e2e-1',
  );
  await page.getByRole('button', { name: 'Technical details' }).click();
  await expect(page.getByText('Evidence Service')).toBeVisible();
  await expect(page.getByText('provenance-e2e-1')).toBeVisible();
  expect(requests).toEqual([{ query: 'salary', scope: 'documents' }]);
});

test('D08 trusted report supports source drill-down and deterministic export', async ({ page }) => {
  const report = {
    reportId: 'report-e2e-1',
    customerId: 'reference-customer',
    state: 'GENERATED',
    generatedAt: '2026-09-01T00:00:00Z',
    items: [
      {
        label: 'Monthly income',
        value: 125000,
        unit: 'INR',
        source: {
          sourceType: 'FinancialFact',
          sourceId: 'fact-e2e-1',
          authoritativeOwner: 'Financial Profile Service',
          evidenceReferenceId: 'evidence-e2e-1',
          financialProvenanceReferenceId: 'provenance-e2e-1',
          calculationLineageReferenceId: null,
        },
      },
      {
        label: 'Savings ratio',
        value: 0.36,
        unit: 'RATIO',
        source: {
          sourceType: 'FinancialCalculation',
          sourceId: 'calculation-e2e-1',
          authoritativeOwner: 'Financial Rules Service',
          evidenceReferenceId: null,
          financialProvenanceReferenceId: 'provenance-e2e-1',
          calculationLineageReferenceId: 'lineage-e2e-1',
          ruleId: 'savings-ratio',
          ruleVersion: '1',
          sourceCalculationIds: ['calculation-e2e-1'],
        },
      },
    ],
    sourceFinancialReferences: ['fact-e2e-1', 'calculation-e2e-1'],
    evidenceReferences: ['evidence-e2e-1'],
    financialProvenanceReferences: ['provenance-e2e-1'],
    calculationLineageReferences: ['lineage-e2e-1'],
    aiResponseTraceReference: null,
    auditCompatibilityReferenceId: 'audit-compatible-report-e2e-1',
    export: {
      fileName: 'trusted-financial-report.json',
      mediaType: 'application/json',
      content: '{}',
      sha256: 'ABC123',
    },
  };
  report.export.content = JSON.stringify({
    reportId: report.reportId,
    items: report.items,
    calculationLineageReferences: report.calculationLineageReferences,
  });
  report.export.sha256 = createHash('sha256').update(report.export.content).digest('hex');
  const jobs: unknown[] = [];
  let statusReads = 0;
  let reportReads = 0;
  const job = {
    jobId: 'report-job-e2e-1',
    reportId: report.reportId,
    state: 'Scheduled',
    attempt: 1,
    failureCode: null,
    retryable: false,
    updatedAt: report.generatedAt,
  };
  await page.route('**/product-api/v1/reports', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers()['x-monergy-tenant']).toBe('T001');
    expect(route.request().headers()['x-monergy-session']).toBe('browser-product-session');
    jobs.push(route.request().postDataJSON());
    await route.fulfill({ json: job });
  });
  await page.route('**/product-api/v1/reports/jobs/' + job.jobId, async (route) => {
    expect(route.request().method()).toBe('GET');
    statusReads += 1;
    await route.fulfill({ json: { ...job, state: 'Completed' } });
  });
  await page.route('**/product-api/v1/reports/' + report.reportId, async (route) => {
    expect(route.request().method()).toBe('GET');
    reportReads += 1;
    await route.fulfill({ json: report });
  });
  await connectProductWorkspace(page, '/reports', {
    capabilities: ['reporting.report.generate', 'reporting.report.read'],
  });
  await expect(
    page.getByRole('heading', {
      name: 'Bring your trusted financial information into one exportable view.',
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Generate basic summary' }).click();
  await expect(page.getByRole('heading', { name: 'Included in this summary' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'View source & history' })).toHaveAttribute(
    'href',
    '/finances?fact=fact-e2e-1',
  );
  const calculation = page.locator('article').filter({ hasText: 'Savings ratio' });
  await calculation.getByRole('button', { name: 'Technical details' }).click();
  await expect(calculation.getByText('calculation-e2e-1').first()).toBeVisible();
  await expect(calculation.getByText('savings-ratio · 1')).toBeVisible();
  expect(jobs).toEqual([{ operationId: expect.stringMatching(/^[0-9a-f]{32}$/) }]);
  expect(statusReads).toBe(1);
  expect(reportReads).toBe(1);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export basic summary' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('trusted-financial-report.json');
  const bytes = await readFile(await download.path());
  expect(bytes.toString('utf8')).toBe(report.export.content);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(report.export.sha256);
  expect(bytes.toString('utf8')).toContain('lineage-e2e-1');
});
