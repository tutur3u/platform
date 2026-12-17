// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

const addMailSenderBlock = vi.hoisted(() => vi.fn());
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/internal-api', () => ({
  addMailSenderBlock,
  listMailSenderBlocks: vi.fn(),
  removeMailSenderBlock: vi.fn(),
}));
vi.mock('./use-mail-bootstrap', () => ({ useMailBootstrap: vi.fn() }));

import { holdMailAction } from './mail-undo-window';
import { useMailSenderBlockMutations } from './use-mail-sender-blocks';

it('saves a waiting archive before blocking a sender reloads the list', async () => {
  const order: string[] = [];
  addMailSenderBlock.mockImplementation(async () => {
    order.push('block');
    return { block: { matchType: 'address', value: 'a@example.com' } };
  });
  const client = new QueryClient();
  const { result } = renderHook(
    () => useMailSenderBlockMutations('ws', 'box'),
    {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    }
  );
  const held = holdMailAction({
    message: 'Archived',
    threadId: 'thread',
    undoLabel: 'Undo',
  }).then(({ outcome }) => order.push(outcome));

  await act(() =>
    result.current.add.mutateAsync({
      matchType: 'address',
      value: 'a@example.com',
    } as never)
  );
  await held;
  expect(order).toEqual(['save', 'block']);
});
