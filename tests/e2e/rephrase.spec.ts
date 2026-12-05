import { test, expect, type Page } from '@playwright/test';
async function freshDraft(page: Page, text: string) {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await expect(editor).toBeVisible();
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: 'New draft', exact: true }).click();
  await expect(page.getByLabel('Draft library')).toHaveCount(0);
  await editor.fill(text);
  return editor;
}
// Syntax highlighting can split one marked range into several spans.
const marked = (page: Page) => async () =>
  (await page.locator('.rephrase-original').allTextContents()).join('');
test('rephrases the sentence at the cursor in the chosen mode and undo restores it', async ({
  page,
}) => {
  const editor = await freshDraft(
    page,
    'First sentence. The results was good and shows improvement.',
  );
  await editor.press('Control+End');
  for (let i = 0; i < 5; i++) await editor.press('ArrowLeft');
  await editor.press('Alt+r');
  await expect(page.getByRole('menu', { name: 'Rephrase mode' })).toBeVisible();
  await page.keyboard.press('2');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect
    .poll(marked(page))
    .toBe('The results was good and shows improvement.');
  await expect(page.locator('.rephrase-text')).toHaveText(
    'A shorter rewrite of the passage.',
  );
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to replace',
  );
  await editor.press('Tab');
  await expect(editor).toContainText(
    'First sentence. A shorter rewrite of the passage.',
  );
  await expect(editor).not.toContainText('results was good');
  await expect(page.locator('.rephrase-original')).toHaveCount(0);
  await editor.press('Control+z');
  await expect(editor).toContainText(
    'First sentence. The results was good and shows improvement.',
  );
});
test('expands a selection to full sentences, offers another version, and Esc keeps the original', async ({
  page,
}) => {
  const original = 'First sentence. Second one here. Third.';
  const editor = await freshDraft(page, original);
  await editor.press('Control+Home');
  await editor.press('ArrowRight');
  await editor.press('ArrowRight');
  for (let i = 0; i < 18; i++) await editor.press('Shift+ArrowRight');
  await page.getByRole('button', { name: 'Rephrase', exact: true }).click();
  await page.getByRole('menuitem', { name: /Fix grammar/ }).click();
  await expect.poll(marked(page)).toBe('First sentence. Second one here.');
  await expect(page.locator('.rephrase-text')).toHaveText(
    'A grammar rewrite of the passage.',
  );
  await editor.press('Shift+Tab');
  await expect(page.locator('.rephrase-text')).toHaveText(
    'Another grammar rewrite of the passage.',
  );
  await expect.poll(marked(page)).toBe('First sentence. Second one here.');
  await editor.press('Escape');
  await expect(page.locator('.rephrase-original, .rephrase-text')).toHaveCount(
    0,
  );
  await expect(editor).toHaveText(original);
  await editor.press('Alt+r');
  await page.keyboard.press('5');
  const actions = page.getByRole('group', { name: 'Suggestion actions' });
  await actions.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(marked(page)).toBe('First sentence. Second one here.');
  await actions.getByRole('button', { name: 'Replace' }).click();
  await expect(editor).toHaveText(
    'Another grammar rewrite of the passage. Third.',
  );
  await expect(editor).toBeFocused();
});
test('typing during a rewrite cancels it and Esc closes the menu', async ({
  page,
}) => {
  const editor = await freshDraft(page, 'Only one sentence here.');
  await editor.press('Alt+r');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(editor).toBeFocused();
  await editor.press('Alt+r');
  await page.keyboard.press('1');
  await editor.press('End');
  await editor.type(' More');
  await page.waitForTimeout(500);
  await expect(page.locator('.rephrase-original, .rephrase-text')).toHaveCount(
    0,
  );
  await expect(editor).toContainText('Only one sentence here. More');
});
