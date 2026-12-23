import { describe, expect, it, vi } from 'vitest';
import { setWorkspacePublicCredits } from './external-project-credits';

describe('setWorkspacePublicCredits', () => {
  it.each([true, false])(
    'sends %s with the expected site to the credits policy route',
    async (enabled) => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
      await expect(
        setWorkspacePublicCredits(
          'ws 1',
          { enabled, expectedProject: 'site-main' },
          {
            baseUrl: 'https://internal.example.com',
            fetch: fetchMock as unknown as typeof fetch,
          }
        )
      ).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(
        'https://internal.example.com/api/v1/workspaces/ws%201/external-projects/credits-policy'
      );
      expect(init).toMatchObject({
        body: JSON.stringify({ enabled, expectedProject: 'site-main' }),
        cache: 'no-store',
        method: 'PUT',
      });
    }
  );

  it('rejects when the change is refused', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ error: 'Forbidden' }),
      ok: false,
      status: 403,
      text: async () => '{"error":"Forbidden"}',
    });
    await expect(
      setWorkspacePublicCredits(
        'ws-1',
        { enabled: true, expectedProject: 'site-main' },
        {
          baseUrl: 'https://internal.example.com',
          fetch: fetchMock as unknown as typeof fetch,
        }
      )
    ).rejects.toThrow();
  });
});
