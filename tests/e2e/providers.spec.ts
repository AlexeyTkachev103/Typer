import { test, expect } from '@playwright/test';
import { FAKE_OPENAI_KEY } from '../fixtures/fake-openai';
test.afterAll(async ({ request }) => {
  // Later browser tests expect the default test provider.
  await request.put('/api/providers/codex', {
    headers: { Origin: 'http://127.0.0.1:3100' },
    data: { activate: true },
  });
});
test('switches to a custom provider, remembers it after reload, and never shows the key', async ({
  page,
}) => {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await expect(editor).toBeVisible();
  const status = page.getByRole('region', { name: 'Model provider' });
  // A select's accessible name also includes its selected option.
  const provider = page.getByRole('combobox', { name: /^Provider/ });
  const connectionWarning = page.getByRole('button', {
    name: 'Review connection',
  });
  await expect(connectionWarning).toHaveCount(0);
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(status).toContainText('Connected with ChatGPT');
  await provider.selectOption('custom');
  await expect(status).toContainText('Connect Custom');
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
  await expect(status).toContainText('Connected with ChatGPT');
  await page.keyboard.press('Escape');
  await editor.press('Control+End');
  await editor.press('Control+Space');
  await expect(page.locator('.ghost-text')).toContainText('clear next step');
});
