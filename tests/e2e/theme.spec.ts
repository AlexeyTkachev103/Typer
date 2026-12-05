import { test, expect } from '@playwright/test';

test('follows the system theme and remembers a manual choice without changing the draft', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const root = page.locator('html');
  const toggle = page.getByRole('button', { name: 'Dark theme', exact: true });
  const editor = page.getByRole('textbox', { name: 'Document text' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await editor.fill('A thought in the evening.');
  await expect(editor).toHaveCSS('caret-color', 'rgb(233, 234, 241)');
  await editor.press('Control+Space');
  await expect(page.getByTestId('suggestion-status')).toContainText(
    'Tab to accept',
  );
  await expect(page.locator('.ghost-text')).toBeVisible();
  await editor.press('Tab');
  const accepted = await editor.innerText();
  await toggle.focus();
  await toggle.press('Space');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(editor).toHaveText(accepted);
  await editor.press('Control+z');
  await expect(editor).toHaveCSS('caret-color', 'rgb(32, 35, 43)');
  await expect(editor).toHaveText('A thought in the evening.');
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(editor).toHaveText('A thought in the evening.');
  await toggle.click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByRole('button', { name: 'New draft', exact: true }).click();
  await expect(page.getByLabel('Draft library')).toHaveCount(0);
  await expect(root).toHaveAttribute('data-theme', 'dark');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`${colorScheme} editor, suggestions and panels have readable contrast and fit narrow screens`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      colorScheme,
    );
    const editor = page.getByRole('textbox', { name: 'Document text' });
    await page.getByLabel('Document title').fill('After the last light');
    await editor.fill(
      'Careful observation is the beginning of a useful question. Each finding creates space for the next idea.',
    );
    await editor.press('Control+Space');
    await expect(page.getByTestId('suggestion-status')).toContainText(
      'Tab to accept',
    );
    const contrast = async (foreground: string, background: string) =>
      page.evaluate(
        ({ foreground, background }) => {
          const luminance = (color: string) => {
            const channels = color
              .match(/[\d.]+/g)!
              .slice(0, 3)
              .map(Number)
              .map((value) => {
                const v = value / 255;
                return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
              });
            return (
              channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
            );
          };
          const a = luminance(
            getComputedStyle(document.querySelector(foreground)!).color,
          );
          const b = luminance(
            getComputedStyle(document.querySelector(background)!)
              .backgroundColor,
          );
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        },
        { foreground, background },
      );
    expect(await contrast('.cm-content', 'html')).toBeGreaterThanOrEqual(4.5);
    expect(await contrast('.ghost-text', 'html')).toBeGreaterThanOrEqual(4.5);
    expect(await contrast('.suggestion-status', 'html')).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      await contrast('.accept-button', '.accept-button'),
    ).toBeGreaterThanOrEqual(4.5);
    expect(await contrast('.document-bottom', 'html')).toBeGreaterThanOrEqual(
      4.5,
    );
    await expect(editor).toHaveCSS('font-size', '18px');
    await page.screenshot({
      path: `test-results/typer-${colorScheme}-editor.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Writing settings' }).click();
    await page
      .getByLabel('Role prompt')
      .fill('Use precise and concise academic prose.');
    expect(
      await contrast('.settings-fields textarea', '.settings-fields textarea'),
    ).toBeGreaterThanOrEqual(4.5);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `test-results/typer-${colorScheme}-settings.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Close settings' }).click();
    await page.getByRole('button', { name: 'Open library' }).click();
    expect(
      await contrast('.draft-item strong', '.drawer'),
    ).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({
      path: `test-results/typer-${colorScheme}-library.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Close library' }).click();
    await expect(
      page.getByRole('button', { name: 'Dark theme', exact: true }),
    ).toBeInViewport();
  });
}
