// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { holdMailAction } from './mail-undo-window';
import { useMailSpamFeedback } from './use-mail-spam-feedback';

const mocks = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@tuturuuu/internal-api', () => ({
  reportMailSpam: vi.fn(async () => {
    mocks.calls.push('report');
  }),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { dismiss: vi.fn(), error: vi.fn(), success: vi.fn(() => 'notice') },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

it('saves a waiting Archive before a spam report reloads the mailbox', async () => {
  const client = new QueryClient();
  vi.spyOn(client, 'invalidateQueries').mockImplementation(async () => {
    mocks.calls.push('reload');
  });
  const held = holdMailAction({
    message: 'archived',
    threadId: 'a',
    undoLabel: 'undo',
  }).then(({ outcome }) => mocks.calls.push(outcome));
  const { result } = renderHook(() => useMailSpamFeedback('ws', 'box'), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
  act(() => result.current.mutate({ messageId: 'b', verdict: 'spam' }));
  await waitFor(() => expect(mocks.calls).toContain('reload'));
  expect(mocks.calls.indexOf('save')).toBeGreaterThanOrEqual(0);
  expect(mocks.calls.indexOf('save')).toBeLessThan(
    mocks.calls.indexOf('reload')
  );
  await held;
});
