import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

interface ProductSessionFixtureOptions {
  actorId?: string;
  customerId?: string;
  customerName?: string;
  customerDetail?: string;
  capabilities?: string[];
}

export async function completeProductWorkspaceConnection(page: Page) {
  await expect(page.locator('.mw-shell')).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByLabel('Local access key').fill('browser-product-fixture-only');
  await page.getByRole('button', { name: 'Connect workspace' }).click();
  await expect(page.locator('.mw-shell')).toBeVisible();
}

export async function connectProductWorkspace(
  page: Page,
  path = '/',
  options: ProductSessionFixtureOptions = {},
) {
  const actorId = options.actorId ?? 'A100';
  const session = {
    tenantId: 'T001',
    actorId,
    authenticationContextId: 'browser-product-session',
    subjectVersion: 1,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  };
  const context = {
    tenantId: 'T001',
    actorId,
    customerId: options.customerId ?? 'reference-customer',
    customerName: options.customerName ?? 'Alex Morgan',
    customerDetail: options.customerDetail ?? 'Personal workspace',
    capabilities: options.capabilities ?? [
      'evidence.document.upload',
      'evidence.document.read',
      'document-intelligence.document.process',
      'financial-profile.profile.read',
      'search.query.execute',
      'reporting.report.generate',
    ],
    environment: 'Test environment',
    dataDurability: 'Temporary data',
    productionAccepted: false,
  };
  await page.route('**/entry-api/local/v1/context', async (route) => {
    await route.fulfill({ json: { kind: 'tenant', tenantId: 'T001', displayName: 'Test organization' } });
  });
  await page.route('**/identity-api/**', async (route) => {
    if (/\/(persona-credentials|customer-registration|customer-email-access)$/.test(new URL(route.request().url()).pathname)) {
      await route.fulfill({ json: { enabled: false } });
      return;
    }
    await route.fulfill({ json: route.request().url().endsWith('/revoke') ? true : session });
  });
  await page.route('**/product-api/v1/context', async (route) => {
    await route.fulfill({ json: context });
  });
  await page.route('**/product-api/v1/evidence', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fulfill({ status: 405, json: { error: 'METHOD_NOT_ALLOWED' } });
      return;
    }
    await route.fulfill({ json: { items: [], dataDurability: 'Temporary data' } });
  });
  await page.goto(path);
  await completeProductWorkspaceConnection(page);
}
