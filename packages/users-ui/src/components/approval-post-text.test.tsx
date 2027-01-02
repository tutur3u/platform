// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApprovalHomework } from './approval-homework';
import { ApprovalPostTextProvider } from './approval-post-text';

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
afterEach(cleanup);

const item = {
  homework: [
    {
      id: 'a',
      title: 'Page 3',
      description: 'Plain question',
      formatted: { type: 'doc' },
      max_score: null,
      completed: null,
      score: null,
    },
  ],
  homework_note: { text: 'Plain note', content: null },
};

it('shows approvers the formatted text, and plain text where there is none', () => {
  render(
    <ApprovalPostTextProvider
      value={({ text }) => <p>{`formatted ${text}`}</p>}
    >
      <ApprovalHomework item={item} wsId="ws" />
    </ApprovalPostTextProvider>
  );
  expect(screen.getByText('formatted Plain question')).toBeTruthy();
  expect(screen.getByText('Plain note')).toBeTruthy();
});

it('falls back to plain text without the view of an app', () => {
  render(<ApprovalHomework item={item} wsId="ws" />);
  expect(screen.getByText('Plain question')).toBeTruthy();
});
