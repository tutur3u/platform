import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import { AiGenerateDialog } from './ai-generate-dialog';

const mutation = vi.hoisted(() => ({
  isError: false,
  isPending: false,
  isSuccess: false,
  mutate: vi.fn(),
}));

vi.mock('./use-ai-generate', () => ({ useAiGenerate: () => mutation }));

afterEach(cleanup);

it.each([
  { locale: 'en', messages: en },
  { locale: 'vi', messages: viMessages },
])('names the credits before the start ($locale)', ({ locale, messages }) => {
  const { cost, actions } = messages.teachModules.aiGenerate;
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <AiGenerateDialog courseId="course" onClose={vi.fn()} wsId="workspace" />
    </NextIntlClientProvider>
  );

  const note = screen.getByText(cost);
  const start = screen.getByRole('button', { name: actions.generate });
  expect(note.textContent).toContain('100');
  expect(
    note.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(mutation.mutate).not.toHaveBeenCalled();
});
