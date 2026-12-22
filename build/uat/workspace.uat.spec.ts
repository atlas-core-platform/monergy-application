import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
const profile = JSON.parse(readFileSync('.artifacts/uat/ci/profile.json', 'utf8')) as {
  identities: { tenantId: string; actorId: string; token: string }[];
  onboarding?: boolean;
};
async function localKey(page: Page) {
  const key = page.getByLabel('Local access key');
  const switchMethod = page.getByRole('button', { name: 'Use a local test key', exact: true });
  await expect(key.or(switchMethod)).toBeVisible();
  if (await switchMethod.isVisible()) await switchMethod.click();
  await expect(key).toBeVisible();
  return key;
}

function entryUrl(page: Page, hostname: string, path: string) {
  const url = new URL(page.url());
  url.hostname = hostname;
  url.pathname = path;
  url.search = '';
  url.hash = '';
  return url.toString();
}

test('local UAT direct routes and invalid credentials never expose the protected shell', async ({
  page,
}) => {
  for (const route of ['/', '/search', '/reports', '/foundation', '/vs02', '/access/users']) {
    await page.goto(route);
    await localKey(page);
    await expect(page.locator('.mw-shell')).toHaveCount(0);
    await expect(page.getByRole('navigation')).toHaveCount(0);
  }
  for (const route of ['/operations', '/platform']) {
    await page.goto(entryUrl(page, 'platform.localhost', route));
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    await expect(page.locator('.mw-shell')).toHaveCount(0);
  }
  await page.goto('/access/users');
  await (await localKey(page)).fill('invalid-uat-test-key');
  await page.getByRole('button', { name: 'Connect workspace', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Unable to connect');
  await expect(page.locator('.mw-shell')).toHaveCount(0);
  await page.goto(entryUrl(page, 't002.localhost', '/access/users'));
  await (
    await localKey(page)
  ).fill(
    profile.identities.find(
      (identity) => identity.tenantId === 'T001' && identity.actorId === 'A900',
    )?.token ?? '',
  );
  await page.getByRole('button', { name: 'Connect workspace', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect workspace', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toContainText('Unable to connect');
  await expect(page.locator('.mw-shell')).toHaveCount(0);
});
test('real tenant administration, sessions, canonical audit and service readiness', async ({
  page,
}) => {
  await page.goto('/access');
  await expect(page.locator('.mw-shell')).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await (
    await localKey(page)
  ).fill(
    profile.identities.find(
      (identity) => identity.tenantId === 'T001' && identity.actorId === 'A900',
    )?.token ?? '',
  );
  await page.getByRole('button', { name: 'Connect workspace' }).click();
  if (profile.onboarding) {
    await expect(
      page.getByRole('heading', { name: 'Welcome to Monergy — Set up your organization' }),
    ).toBeVisible();
    await expect(page.locator('.mw-shell')).toHaveCount(0);
    await page.getByLabel('I have reviewed the organization details').check();
    await page.getByLabel('I understand how roles and customer access work').check();
    await page.getByRole('button', { name: 'Complete setup' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Access overview', exact: true })).toBeVisible();
  const navigation = page.getByRole('navigation', { name: 'Organization Settings navigation' });
  await expect(navigation.getByRole('link', { name: 'System Expert' })).toHaveCount(0);
  await navigation.getByRole('link', { name: 'People', exact: true }).click();
  await page.getByRole('button', { name: 'Create person', exact: true }).click();
  await page.getByLabel('Email address').fill('uat-single@example.test');
  await page.getByRole('combobox', { name: 'Business role' }).click();
  await page.getByTitle('Disposable UAT tester', { exact: true }).click();
  await page.getByRole('button', { name: 'Review person', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Review onboarding' }).getByText('uat-single@example.test'),
  ).toBeVisible();
  await page
    .getByRole('dialog', { name: 'Review new person', exact: true })
    .getByRole('button', { name: 'Create person', exact: true })
    .click();
  await expect(page.getByText('Person created.')).toBeVisible();
  await page.getByLabel('Close', { exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const users = page.getByRole('region', { name: 'People', exact: true });
  await expect(users.getByText('uat-single@example.test', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Import people', exact: true }).click();
  await page.getByText('Paste CSV instead').click();
  await page
    .getByRole('textbox', { name: 'CSV contents' })
    .fill('email,role_code,group_codes\nuat-onboard@example.test,uat-boundary-tester,');
  await page.getByRole('button', { name: 'Validate entire file' }).click();
  await page.getByRole('button', { name: 'Confirm onboarding' }).click();
  await page.getByRole('button', { name: 'Onboard people', exact: true }).click();
  await expect(page.getByText('Person access activated.')).toBeVisible();
  await page.getByLabel('Close', { exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(users.getByText('uat-onboard@example.test', { exact: true })).toBeVisible();
  if (profile.onboarding) {
    await navigation.getByRole('link', { name: 'Customer Assignments', exact: true }).click();
    await page.getByRole('button', { name: 'Assign customer', exact: true }).click();
    await page.getByRole('combobox', { name: 'Advisor', exact: true }).click();
    await page.getByTitle('a300@example.test', { exact: true }).click();
    await page.getByRole('combobox', { name: 'Customer', exact: true }).click();
    await page.getByTitle('Reference Customer · Primary UAT customer', { exact: true }).click();
    await page.getByRole('button', { name: 'Review assignment', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Review customer access' })).toContainText(
      'Reference Customer',
    );
    const assignmentDialog = page.getByRole('dialog', {
      name: 'Review customer assignment',
      exact: true,
    });
    const assignmentResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          '/access-api/v1/administration/customer-relationships' &&
        response.request().method() === 'POST',
    );
    await assignmentDialog.getByRole('button', { name: 'Assign customer', exact: true }).click();
    expect((await assignmentResponse).ok()).toBe(true);
    await expect(
      page.getByText(
        'Customer assigned. Access still requires role permissions and current customer Consent.',
      ),
    ).toBeVisible();
    const reviewRemoval = page.getByRole('button', {
      name: 'Review removal for Reference Customer and a300@example.test',
    });
    await expect(reviewRemoval).toBeVisible();
    await reviewRemoval.click();
    const removalDialog = page.getByRole('dialog', {
      name: 'Review customer removal',
      exact: true,
    });
    await expect(removalDialog).toBeVisible();
    const removeAssignment = removalDialog.getByRole('button', {
      name: 'Remove assignment',
      exact: true,
    });
    await expect(removeAssignment).toBeEnabled();
    const removalResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.startsWith(
          '/access-api/v1/administration/customer-relationships/',
        ) && response.request().method() === 'DELETE',
    );
    await removeAssignment.click();
    expect((await removalResponse).ok()).toBe(true);
    await expect(
      page.getByText('Customer assignment removed. This relationship no longer authorizes access.'),
    ).toBeVisible();
  }
  await navigation.getByRole('link', { name: 'Security & Sessions', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Revoke all for A900' }).first()).toBeVisible();
  await navigation.getByRole('link', { name: 'Access Activity', exact: true }).click();
  await expect(page.getByText('All user sessions revoked', { exact: true }).first()).toBeVisible();
  await page.goto(entryUrl(page, 'platform.localhost', '/platform'));
  const password = process.env.MONERGY_UAT_PLATFORM_PASSWORD;
  if (!password) throw new Error('Disposable platform credential is required.');
  await page.getByLabel('Email', { exact: true }).fill('a950.platform@example.test');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'System status' })).toBeVisible();
  await expect(page.getByText('Available', { exact: true })).toHaveCount(14);
  await expect(page.getByRole('heading', { name: 'Release readiness' })).toBeVisible();
  await expect(
    page.getByText(/This workspace cannot open organization or customer information/),
  ).toBeVisible();
  await page.screenshot({ path: '.artifacts/uat-workspace.png', fullPage: true });
  // Browser refresh cannot recover a bearer token from browser storage.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.locator('.mw-shell')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage)
        .concat(Object.keys(sessionStorage))
        .filter((key) => /session|token|auth/i.test(key)),
    ),
  ).toEqual([]);
});
