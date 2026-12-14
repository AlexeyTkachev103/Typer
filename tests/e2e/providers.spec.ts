import { test, expect } from '@playwright/test';
import { FAKE_OPENAI_KEY } from '../fixtures/fake-openai';
test.afterAll(async ({ request }) => {
  // Later browser tests expect the default test provider.
  await request.put('/api/providers/codex', {
    headers: { Origin: 'http://127.0.0.1:3100' },
    data: { activate: true },
  });
});
test('a stalled connection check shows a timeout and allows a retry', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Writing settings' }).click();
  const connection = page.getByRole('region', { name: 'Connection check' });
  const result = connection.getByRole('status');
  const check = connection.getByRole('button', { name: 'Check connection' });
  await expect(result).toContainText('Connection successful');
  const statusUrl = '**/api/status';
  // Leave the request pending as if the local service held the connection open.
  await page.route(statusUrl, () => {});
  await Promise.all([page.waitForRequest(statusUrl), check.click()]);
  await expect(
    connection.getByRole('button', { name: 'Checking…', exact: true }),
  ).toBeDisabled();
  await expect(result).toContainText('Checking connection…');
  await expect(result).not.toContainText('Connection successful');
  await page.clock.fastForward(19_000);
  await expect(result).toContainText('Connection failed');
  await expect(result).toContainText(
    'The connection check timed out. Try again.',
  );
  await expect(result).not.toContainText('codex login');
  await expect(check).toBeEnabled();
  await page.unroute(statusUrl);
  await check.click();
  await expect(result).toContainText('Connection successful');
  await expect(result).not.toContainText('Connection failed');
});

test('loads installed Ollama models and remembers the selected tag', async ({
  page,
  request,
}) => {
  const endpoint = 'http://127.0.0.1:3101/ollama/v1';
  const configured = await request.put('/api/providers/ollama', {
    headers: { Origin: 'http://127.0.0.1:3100' },
    data: { baseUrl: endpoint, model: 'mistyped' },
  });
  expect(configured.ok()).toBe(true);

  await page.goto('/');
  await page.getByRole('button', { name: 'Writing settings' }).click();
  const provider = page.getByRole('combobox', { name: /^Provider/ });
  const model = page.getByRole('combobox', { name: /^Model/ });
  const load = page.getByRole('button', { name: 'Load models' });
  const baseUrl = page.getByLabel('Base URL');
  await provider.selectOption('ollama');
  await expect(model).toBeEnabled();
  await expect(model.locator('option[value="mistyped"]')).toHaveAttribute(
    'disabled',
    '',
  );

  await baseUrl.fill(endpoint + '/');
  await expect(model).toBeDisabled();
  await expect(load).toBeDisabled();
  await page.getByRole('button', { name: 'Save and connect' }).click();
  await expect(baseUrl).toHaveValue(endpoint);
  await expect(load).toBeEnabled();
  const [status] = await Promise.all([
    page.waitForResponse('**/api/status'),
    load.click(),
  ]);
  expect(await status.json()).toMatchObject({
    provider: 'ollama',
    models: [{ id: 'gemma3:4b' }, { id: 'qwen3:8b' }],
  });
  await expect(model.locator('option[value="qwen3:8b"]')).toHaveText(
    'qwen3:8b',
  );
  await model.selectOption('qwen3:8b');
  await expect(model).toHaveValue('qwen3:8b');
  await page.reload();
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(provider).toHaveValue('ollama');
  await expect(model).toHaveValue('qwen3:8b');
  await expect(model).toBeEnabled();
  await provider.selectOption('codex');
  await expect(
    page.getByRole('button', { name: 'Check connection' }),
  ).toBeVisible();
});

test('switches to a custom provider, remembers it after reload, and never shows the key', async ({
  page,
}) => {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await expect(editor).toBeVisible();
  const status = page
    .getByRole('region', { name: 'Connection check' })
    .getByRole('status');
  // A select's accessible name also includes its selected option.
  const provider = page.getByRole('combobox', { name: /^Provider/ });
  const connectionWarning = page.getByRole('button', {
    name: 'Review connection',
  });
  await expect(connectionWarning).toHaveCount(0);
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(status).toContainText('Connection successful');
  await provider.selectOption('custom');
  await expect(status).toContainText('Connection failed');
  await expect(status).toContainText('Enter a base URL for Custom');
  await page.getByLabel('Base URL').fill('http://127.0.0.1:3101/v1');
  await page.getByLabel('API key').fill(FAKE_OPENAI_KEY);
  await page.getByRole('button', { name: 'Save and connect' }).click();
  await expect(status).toContainText('Connected to Custom');
  await expect(page.getByLabel('API key')).toHaveValue('');
  const model = page.getByRole('combobox', { name: /^Model/ });
  await model.fill('fake-writer');
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/providers/custom') &&
        r.request().method() === 'PUT',
    ),
    model.press('Enter'),
  ]);
  await page.keyboard.press('Escape');
  await editor.fill('A custom opening.');
  await expect(page.locator('.ghost-text')).toContainText(
    'Written by the custom endpoint.',
  );
  await page.reload();
  await expect(editor).toBeVisible();
  await expect(connectionWarning).toHaveCount(0);
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(status).toContainText('Connected to Custom');
  await expect(provider).toHaveValue('custom');
  await expect(model).toHaveValue('fake-writer');
  await expect(page.getByLabel('Base URL')).toHaveValue(
    'http://127.0.0.1:3101/v1',
  );
  const key = page.getByLabel('API key');
  await expect(key).toHaveValue('');
  await expect(key).toHaveAttribute('placeholder', /Saved …0042/);
  expect(await page.content()).not.toContain(FAKE_OPENAI_KEY);
  await provider.selectOption('codex');
  await expect(status).toContainText('Connection successful');
  await expect(status).toContainText('Test connection');
  await page.keyboard.press('Escape');
  await editor.press('Control+End');
  await editor.press('Control+Space');
  await expect(page.locator('.ghost-text')).toContainText('clear next step');
});
