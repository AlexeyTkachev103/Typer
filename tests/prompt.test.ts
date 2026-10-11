import { it, expect } from 'vitest';
import { buildPrompt, WRITING_INSTRUCTIONS } from '../src/server/prompt';
import {
  defaultSettings,
  settingsSchema,
  suggestionRequestSchema,
} from '../src/shared/contracts';
it('includes both sides of the cursor, notes, brief and rejected alternative as data', () => {
  const p = JSON.parse(
    buildPrompt({
      requestId: 'r1',
      documentId: 'd1',
      revision: 2,
      text: 'BeforeAfter',
      cursor: 6,
      settings: {
        ...defaultSettings,
        notes: 'Source [1]',
        brief: 'Discuss uncertainty',
      },
      rejected: 'Old suggestion',
    }),
  );
  expect(p.beforeCursor).toBe('Before');
  expect(p.afterCursor).toBe('After');
  expect(p.sourceNotes).toBe('Source [1]');
  expect(p.rejectedSuggestion).toBe('Old suggestion');
  expect(WRITING_INSTRUCTIONS).toContain('Never invent');
  expect(WRITING_INSTRUCTIONS).toContain('2–3');
});
it('rejects invalid cursor positions and excessive input', () => {
  expect(
    suggestionRequestSchema.safeParse({
      requestId: 'r',
      documentId: 'd',
      revision: 0,
      text: 'abc',
      cursor: 4,
      settings: defaultSettings,
    }).success,
  ).toBe(false);
});

it('preserves a multiline role prompt separately from source material', () => {
  const rolePrompt =
    'Выступай в роли академического редактора.\nБез местоимения «мы», списков и Markdown.';
  const request = suggestionRequestSchema.parse({
    requestId: 'role',
    documentId: 'draft',
    revision: 1,
    text: 'Исследование показывает',
    cursor: 'Исследование показывает'.length,
    settings: {
      ...defaultSettings,
      rolePrompt,
      notes: 'Quoted source material',
    },
  });
  const prompt = JSON.parse(buildPrompt(request));
  expect(prompt.rolePrompt).toBe(rolePrompt);
  expect(prompt.sourceNotes).toBe('Quoted source material');
});
it('defaults legacy settings to an empty role and validates the role size', () => {
  expect(settingsSchema.parse({ brief: 'Existing draft' }).rolePrompt).toBe('');
  expect(
    settingsSchema.safeParse({ rolePrompt: 'x'.repeat(30000) }).success,
  ).toBe(true);
  expect(
    settingsSchema.safeParse({ rolePrompt: 'x'.repeat(30001) }).success,
  ).toBe(false);
});
