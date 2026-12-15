import { test, expect } from '@playwright/test';
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('textbox', { name: 'Document text' }),
  ).toBeVisible();
});
test('shows Typer branding and Codex sign-in instructions', async ({
  page,
}) => {
  await page.route('**/api/status', (route) =>
    route.fulfill({
      json: {
        connected: false,
        loginRequired: true,
        models: [],
        message: 'Sign in',
      },
    }),
  );
  await page.reload();
  await expect(page).toHaveTitle('Typer — local AI writing editor');
  await expect(page.getByText('Typer', { exact: true })).toBeVisible();
  await expect(page.getByText('Sign in', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Review connection' }).click();
  const result = page
    .getByRole('region', { name: 'Connection check' })
    .getByRole('status');
  await expect(result).toContainText('Connection failed');
  await expect(result).toContainText(
    'run codex login in the same environment as Typer.',
  );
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
test.describe('suggestion actions on touch screens', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 720 } });

  test('tries another, dismisses, and accepts an undoable suggestion', async ({
    page,
  }) => {
    const editor = page.getByRole('textbox', { name: 'Document text' });
    const actions = page.getByRole('group', { name: 'Suggestion actions' });
    const accept = actions.getByRole('button', { name: 'Accept' });
    const opening = 'A mobile opening.';
    await page.getByRole('button', { name: 'Open library' }).tap();
    await page.getByRole('button', { name: 'New draft', exact: true }).tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(actions).toHaveCount(0);
    await editor.fill(opening);
    await expect(accept).toBeVisible();
    await expect(page.getByText('Suggestion ready')).toBeVisible();
    await expect(page.getByText('Tab to accept')).toBeHidden();
    await expect(accept).toHaveAccessibleDescription(/clear next step/);
    const retry = actions.getByRole('button', { name: 'Try again' });
    expect((await retry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await retry.tap();
    await expect(accept).toHaveAccessibleDescription(/different approach/);
    await actions.getByRole('button', { name: 'Dismiss' }).tap();
    await expect(actions).toHaveCount(0);
    await expect(editor).toHaveText(opening);
    await expect(editor).toBeFocused();
    await editor.press('Control+Space');
    await accept.tap();
    await expect(actions).toHaveCount(0);
    await expect(editor).toContainText('This continuation develops');
    await expect(editor).toBeFocused();
    await editor.press('Control+z');
    await expect(editor).toHaveText(opening);
  });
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
  await expect(editor.locator('.cm-placeholder')).toBeVisible();
  await editor.press('Control+z');
  await expect(editor.locator('.cm-placeholder')).toBeVisible();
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
