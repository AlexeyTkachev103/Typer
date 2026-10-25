import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
test('detects conflicting tabs and keeps the unsaved version available', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('textbox', { name: 'Document text' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: 'New draft', exact: true }).click();
  await expect(page.getByLabel('Draft library')).toHaveCount(0);
  const title = 'Conflict ' + Date.now();
  await page.getByLabel('Document title').fill(title);
  await page.getByRole('textbox', { name: 'Document text' }).fill('Original.');
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByLabel('Document title')).toHaveValue(title);
  await page
    .getByRole('textbox', { name: 'Document text' })
    .fill('Saved in the first tab.');
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await second
    .getByRole('textbox', { name: 'Document text' })
    .fill('Keep these conflicting edits.');
  await expect(second.getByRole('alert')).toContainText(
    'changed in another tab',
  );
  await expect(
    second.getByRole('textbox', { name: 'Document text' }),
  ).toContainText('Keep these conflicting edits.');
  await second.getByRole('button', { name: 'Save a copy' }).click();
  await expect(second.getByLabel('Document title')).toHaveValue(
    title + ' — copy',
  );
  await expect(second.getByTestId('save-status')).toHaveText('Saved');
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'Document text' }),
  ).toContainText('Keep these conflicting edits.');
});
test('exports plain text and deletes a draft after an explicit choice', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('textbox', { name: 'Document text' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: 'New draft', exact: true }).click();
  await expect(page.getByLabel('Draft library')).toHaveCount(0);
  const title = 'Delete me ' + Date.now();
  await page.getByLabel('Document title').fill(title);
  await page
    .getByRole('textbox', { name: 'Document text' })
    .fill('Text export body.');
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await page.getByRole('button', { name: 'Open library' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export as plain text' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(title + '.txt');
  expect(await readFile((await file.path())!, 'utf8')).toBe(
    'Text export body.',
  );
  await page.getByRole('button', { name: 'Delete current draft' }).click();
  await page.getByRole('button', { name: 'Delete draft', exact: true }).click();
  await expect(page.getByLabel('Document title')).not.toHaveValue(title);
  await page.getByRole('button', { name: 'Open library' }).click();
  await expect(
    page.getByRole('button', { name: title, exact: true }),
  ).toHaveCount(0);
});
test('wraps long suggestions without horizontal overflow on desktop and narrow screens', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await expect(
    page.getByRole('textbox', { name: 'Document text' }),
  ).toBeVisible();
  await page.getByLabel('Document title').fill('The shape of an idea');
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await editor.fill(
    'Clear scientific writing creates a path from the evidence to the argument. Each sentence should help the reader understand why the next one follows.',
  );
  await editor.press('Control+Space');
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to accept',
  );
  await page.screenshot({
    path: 'test-results/quill-desktop.png',
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: 'test-results/quill-narrow.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(page.getByLabel('Writing brief')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: 'test-results/quill-settings.png',
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test('keeps keyboard focus in panels and returns it when Escape closes them', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('textbox', { name: 'Document text' }),
  ).toBeVisible();
  const settings = page.getByRole('button', { name: 'Writing settings' });
  await settings.click();
  await expect(
    page.getByRole('button', { name: 'Close settings' }),
  ).toBeFocused();
  // The model provider is the first setting, so it is easy to find.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('combobox', { name: /^Provider/ })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByLabel('Source notes')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Writing settings panel')).toHaveCount(0);
  await expect(settings).toBeFocused();
});
