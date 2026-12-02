import { vi } from 'vitest';
import { GATEWAY_PREFIX } from './gateway';

export const secret = 'server-only-test-credential-'.padEnd(43, 'x');
export const events = '/api/v1/workspaces/personal/calendar/events';
export function request(path = events, init: RequestInit = {}) {
  return new Request(
    `https://infrastructure.tuturuuu.com${GATEWAY_PREFIX}${path}`,
    {
      ...init,
      headers: { Authorization: 'Bearer valid-session', ...init.headers },
    }
  );
}
export function dependencies() {
  return {
    verifyToken: vi.fn(async () => true),
    loadSecret: vi.fn(async () => secret),
    fetch: vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [] })),
  };
}
