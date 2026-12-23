import { expect, it, vi } from 'vitest';
import { getWorkspaceChatUnread } from './chat-unread';

it('asks for the summary only, without keeping a copy', async () => {
  const summary = { conversations: [], more: false };
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(summary));

  expect(
    await getWorkspaceChatUnread('ws/1', {
      baseUrl: 'https://web.example.test',
      fetch: fetchMock,
    })
  ).toEqual(summary);

  expect(fetchMock).toHaveBeenCalledOnce();
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toBe(
    'https://web.example.test/api/v1/workspaces/ws%2F1/chat/unread'
  );
  expect(init).toMatchObject({ cache: 'no-store' });
  expect(init?.method ?? 'GET').toBe('GET');
  expect(init?.body).toBeUndefined();
});
