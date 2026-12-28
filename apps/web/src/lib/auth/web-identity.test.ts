import { NextResponse } from 'next/server';
import { expect, it, vi } from 'vitest';
import { trackWebIdentity } from './web-identity';

const read = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAccountSwitchAuth: async () => ({ readOutgoing: read }),
}));

it.each([
  [null, 'a', false],
  ['a', 'a', false],
  ['a', 'b', true],
  ['a', null, false],
] as const)(
  'scopes sign-in cleanup for %s to %s',
  async (before, after, changed) => {
    let current: string | null = before;
    read.mockImplementation(async () =>
      current ? { user: { id: current } } : null
    );
    const finish = await trackWebIdentity(
      new Request('https://tuturuuu.com/login', {
        headers: { cookie: 'session=fixture' },
      })
    );
    current = after;
    const response = await finish(NextResponse.json({}));
    const writes = response.headers.getSetCookie();
    expect(writes.map((write) => write.split('=')[0])).toEqual(
      changed
        ? [
            '__Secure-worlds_session',
            '__Secure-worlds_login_state',
            '__Secure-worlds_join',
          ]
        : []
    );
    for (const write of writes) {
      expect(write).toContain('Path=/worlds');
      expect(write).toContain('Max-Age=0');
    }
  }
);
