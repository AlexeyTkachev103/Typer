import { expect, test, type Page } from '@playwright/test';

async function draftWithText(page: Page, text: string) {
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await expect(editor).toBeVisible();
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: 'New draft', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Draft library' })).toHaveCount(
    0,
  );
  await editor.fill(text);
  return editor;
}

async function findAlternatives(page: Page) {
  await page.getByRole('button', { name: 'Synonymizer', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Synonymizer' });
  await drawer.getByRole('button', { name: 'Find alternatives' }).click();
  return drawer;
}

test('offers word and sentence variants and applies them as separate undoable edits', async ({
  page,
}) => {
  const original = 'A clear report. It explains the findings.';
  const editor = await draftWithText(page, original);
  const drawer = await findAlternatives(page);
  const words = drawer.getByRole('group', { name: 'clear' });
  const sentence = drawer.getByRole('group', {
    name: 'It explains the findings.',
  });
  await expect(words.getByRole('button')).toHaveCount(3);
  await expect(sentence.getByRole('button')).toHaveCount(3);
  await expect(page.locator('.cm-content')).toHaveText(original);

  await words.getByRole('button', { name: 'straightforward' }).click();
  await sentence
    .getByRole('button', { name: 'It clarifies the results.' })
    .click();
  await drawer.getByRole('button', { name: 'Close Synonymizer' }).click();
  await expect(editor).toHaveText(
    'A straightforward report. It clarifies the results.',
  );
  await editor.press('Control+z');
  await expect(editor).toHaveText(
    'A straightforward report. It explains the findings.',
  );
  await editor.press('Control+z');
  await expect(editor).toHaveText(original);
});

test('restricts suggestions and replacements to the selected occurrence', async ({
  page,
}) => {
  const editor = await draftWithText(
    page,
    'clear and clear. It explains the findings.',
  );
  await editor.press('Control+Home');
  for (let i = 0; i < 'clear and '.length; i++)
    await editor.press('ArrowRight');
  for (let i = 0; i < 'clear'.length; i++)
    await editor.press('Shift+ArrowRight');

  const drawer = await findAlternatives(page);
  await expect(drawer.getByRole('status')).toContainText('from the selection');
  await expect(drawer.getByRole('group')).toHaveCount(1);
  await drawer.getByRole('button', { name: 'lucid' }).click();
  await drawer.getByRole('button', { name: 'Close Synonymizer' }).click();
  await expect(editor).toHaveText('clear and lucid. It explains the findings.');
});
