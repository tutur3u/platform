// @vitest-environment node
import { createClient } from '@tuturuuu/supabase/next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reduceSupabaseSessionValue } from './mount-isolation';

const scope = vi.hoisted(() => ({ cookie: '', written: [] as string[] }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [{ name: 'sb-test-auth-token', value: scope.cookie }],
    set: (name: string) => scope.written.push(name),
  }),
  headers: async () => new Headers(),
}));

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

/** What a mounted app reads of a Web session with this many seconds left. */
function mountedSession(left: number) {
  const exp = Math.floor(Date.now() / 1000) + left;
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp, sub: 'actor' })}.c2ln`;
  const session = {
    access_token: token,
    expires_at: exp,
    expires_in: 3600,
    refresh_token: 'refresh',
    token_type: 'bearer',
    user: { aud: 'authenticated', id: 'actor' },
  };
  return reduceSupabaseSessionValue(`base64-${encode(session)}`) ?? '';
}

const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  scope.written.length = 0;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  // The real client runs here: only the auth server's answers are stand-ins.
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    calls.push(url.pathname);
    if (!url.pathname.endsWith('/user'))
      return Response.json(
        { code: 'refresh_token_not_found' },
        { status: 400 }
      );
    const token = new Headers(init?.headers).get('authorization') ?? '';
    const { exp } = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()
    );
    return exp * 1000 > Date.now()
      ? Response.json({ aud: 'authenticated', id: 'actor' })
      : Response.json({ code: 'bad_jwt' }, { status: 403 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  [3600, 'actor'],
  [60, 'actor'],
  [5, 'actor'],
  [-5, undefined],
])(
  'a mounted app uses the session until it ends: %s s left',
  async (left, user) => {
    scope.cookie = mountedSession(left);
    const { data } = await (await createClient()).auth.getUser();
    expect(data.user?.id).toBe(user);
    expect(calls).toEqual(['/auth/v1/user']);
    expect(scope.written).toEqual([]);
  }
);
