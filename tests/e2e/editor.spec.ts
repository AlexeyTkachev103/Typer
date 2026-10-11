import { test, expect } from '@playwright/test';
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('textbox', { name: 'Document text' }),
  ).toBeVisible();
});
test('suggest, accept, undo, replace, dismiss, and keyboard escape', async ({
  page,
}) => {
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await editor.fill('An opening thought.');
  await expect(page.locator('.ghost-text')).toContainText('clear next step');
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to accept',
  );
  await editor.press('Tab');
  await expect(editor).toContainText('This continuation develops');
  await editor.press('Control+z');
  await expect(editor).not.toContainText('This continuation develops');
  await editor.press('Control+Space');
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to accept',
  );
  await editor.press('Shift+Tab');
  await expect(page.locator('.ghost-text')).toContainText('different approach');
  await editor.press('Escape');
  await expect(page.locator('.ghost-text')).toHaveCount(0);
  await editor.press('Tab');
  await expect(editor).not.toBeFocused();
});
test('cancels old suggestions, inserts at the cursor and preserves Markdown and suffix', async ({
  page,
}) => {
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await editor.fill('# Heading\n\nBefore. After.');
  await editor.press('Control+Home');
  await editor.press('ArrowDown');
  await editor.press('ArrowDown');
  for (let i = 0; i < 7; i++) await editor.press('ArrowRight');
  await editor.press('Control+Space');
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to accept',
  );
  await editor.press('Tab');
  await expect(editor).toContainText(
    'Before. This continuation develops the idea. It adds a clear next step. After.',
  );
  await editor.press('Control+Space');
  await editor.press('x');
  await editor.press('Escape');
  await expect(page.locator('.ghost-text')).toHaveCount(0);
  await expect(editor).toContainText('# Heading');
});
test('autosaves, restores, manages drafts and exports/imports text', async ({
  page,
}) => {
  const title = 'Browser test ' + Date.now();
  await page.getByLabel('Document title').fill(title);
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await editor.fill('A saved Markdown draft.');
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByLabel('Document title')).toHaveValue(title);
  await expect(editor).toContainText('A saved Markdown draft.');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export draft' }).click();
  expect((await download).suggestedFilename()).toBe(title + '.md');
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: 'New draft', exact: true }).click();
  await expect(page.getByLabel('Document title')).toHaveValue('Untitled draft');
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'Imported.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Imported text.'),
  });
  await expect(editor).toContainText('Imported text.');
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(editor).toContainText('A saved Markdown draft.');
});
test('settings change the brief and disable automatic suggestions', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await page.getByLabel('Automatic suggestions').uncheck();
  await page.getByLabel('Writing brief').fill('Explain the implications.');
  await page.getByLabel('Source notes').fill('Only use the supplied evidence.');
  await page.getByRole('button', { name: 'Close settings' }).click();
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await editor.fill('Manual draft.');
  await page.waitForTimeout(1100);
  await expect(page.locator('.ghost-text')).toHaveCount(0);
  await editor.press('Control+Space');
  await expect(page.locator('.ghost-text')).toBeVisible();
});

test('role prompt is saved per draft and sent with suggestions and alternatives', async ({
  page,
}) => {
  const sentRoles: string[] = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      const message = JSON.parse(payload.toString());
      if (message.type === 'suggest')
        sentRoles.push(message.request.settings.rolePrompt);
    });
  });
  // Observe a fresh connection before collecting outgoing suggestions.
  await page.reload();
  const title = 'Role prompt ' + Date.now();
  const rolePrompt =
    'Выступай в роли профессионального академического редактора.\nБез местоимения «мы», списков и Markdown.\n' +
    'Сохраняй научный стиль. '.repeat(350);
  await page.getByLabel('Document title').fill(title);
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await page.getByLabel('Automatic suggestions').uncheck();
  await page.getByLabel('Role prompt').fill(rolePrompt);
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await page.reload();
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(page.getByLabel('Role prompt')).toHaveValue(rolePrompt);
  await page.getByRole('button', { name: 'Close settings' }).click();
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await editor.fill('Представленные результаты позволяют');
  await editor.press('Control+Space');
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to accept',
  );
  await editor.press('Shift+Tab');
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to accept',
  );
  expect(sentRoles).toEqual([rolePrompt, rolePrompt]);
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: 'New draft', exact: true }).click();
  await expect(page.getByLabel('Draft library')).toHaveCount(0);
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(page.getByLabel('Role prompt')).toHaveValue('');
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByLabel('Draft library')).toHaveCount(0);
  await page.getByRole('button', { name: 'Writing settings' }).click();
  await expect(page.getByLabel('Role prompt')).toHaveValue(rolePrompt);
});
