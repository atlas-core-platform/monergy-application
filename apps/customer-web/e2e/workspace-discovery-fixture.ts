import type { Page } from '@playwright/test';

// Mirror the public entry contract and deny every workspace the fixture identity
// is not explicitly authorized for. Authorized contexts must still be supplied
// by each journey; no catch-all successful context or real owner is used.
const contexts = {
  product: '/product-api/v1/context',
  administration: '/access-api/v1/administration/context',
  advisor: '/access-api/v1/advisor/context',
  dsa: '/case-api/local/v1/cases/context',
  lender: '/case-api/local/v1/cases/lender/context',
  'financial-professional': '/case-api/local/v1/cases/financial-professional/context',
  'property-valuer': '/case-api/local/v1/cases/property-valuer/context',
  'legal-advisor': '/case-api/local/v1/cases/legal-advisor/context',
  'operations-support': '/jobs-api/local/v1/operations/context',
  'kyc-review': '/identity-api/local/v1/basic-kyc/reviewer-context',
} as const;

type Workspace = keyof typeof contexts;

export async function fixtureWorkspaceDiscovery(
  page: Page,
  allowed: readonly Workspace[] | (() => readonly Workspace[]),
  options: { setupProvidedByJourney?: boolean } = {},
) {
  await page.route('**/entry-api/local/v1/context', (route) =>
    route.fulfill({ json: { kind: 'tenant', tenantId: 'T001', displayName: 'Test organization' } }),
  );
  for (const endpoint of [
    'persona-credentials',
    'customer-registration',
    'customer-email-access',
  ]) {
    await page.route('**/identity-api/local/v1/' + endpoint, (route) =>
      route.fulfill({ json: { enabled: false } }),
    );
  }
  for (const [area, endpoint] of Object.entries(contexts)) {
    await page.route('**' + endpoint, async (route) => {
      if ((typeof allowed === 'function' ? allowed() : allowed).includes(area as Workspace)) {
        await route.fallback();
        return;
      }
      await route.fulfill({ status: 403, json: { error: 'ACCESS_DENIED' } });
    });
  }
  if (!options.setupProvidedByJourney) {
    await page.route('**/uat-api/v1/setup', (route) =>
      route.fulfill({ json: { enabled: false, tenantId: 'T001', customerRelationships: false } }),
    );
  }
}
