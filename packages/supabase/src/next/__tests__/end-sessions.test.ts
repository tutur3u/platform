import { stringToBase64URL } from '@supabase/ssr';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { endSessions } from '../end-sessions';

const SESSION = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

function tokens(session: string, version: string) {
  const claims = JSON.stringify({ iat: 1, session_id: session, version });
  return {
    access_token: `head.${stringToBase64URL(claims)}.sign`,
    refresh_token: `refresh-${version}`,
  };
}
const refuse = (status: number, code: string) =>
  Response.json({ code }, { status });

type Answer = Response | Error;
/** Answers in the given order and keeps what was asked. */
function transport(...answers: Answer[]) {
  const asked: string[] = [];
  const send = vi.fn<typeof fetch>(async (input, init) => {
    const { pathname, search } = new URL(String(input));
    const token = new Headers(init?.headers).get('authorization');
    asked.push([`${pathname}${search}`, token].filter(Boolean).join(' '));
    const answer = answers.shift();
    if (!answer) throw new Error('Unexpected request');
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { asked, send };
}
const LOGOUT = '/auth/v1/logout?scope=local';
const RENEW = '/auth/v1/token?grant_type=refresh_token';

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVER_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
});
afterEach(() => vi.unstubAllEnvs());

it('ends one session with its access token', async () => {
  const mine = tokens(SESSION, 'new');
  const { asked, send } = transport(new Response(null, { status: 204 }));

  expect(await endSessions([mine], send)).toBe(true);
  expect(asked).toEqual([`${LOGOUT} Bearer ${mine.access_token}`]);
});

it('renews an expired access token first', async () => {
  const mine = tokens(SESSION, 'old');
  const { asked, send } = transport(
    refuse(403, 'bad_jwt'),
    Response.json({ access_token: 'renewed' }),
    new Response(null, { status: 204 })
  );

  expect(await endSessions([mine], send)).toBe(true);
  expect(asked).toEqual([
    `${LOGOUT} Bearer ${mine.access_token}`,
    RENEW,
    `${LOGOUT} Bearer renewed`,
  ]);
});

it('uses only the first copy of one session', async () => {
  const newest = tokens(SESSION, 'new');
  const { asked, send } = transport(new Response(null, { status: 204 }));

  expect(await endSessions([newest, tokens(SESSION, 'old')], send)).toBe(true);
  expect(asked).toEqual([`${LOGOUT} Bearer ${newest.access_token}`]);
});

it.each([
  ['session_not_found', [refuse(403, 'session_not_found')]],
  [
    'refresh_token_not_found',
    [refuse(403, 'bad_jwt'), refuse(400, 'refresh_token_not_found')],
  ],
])('counts %s as ended', async (_code, answers) => {
  const { send } = transport(...answers);

  expect(await endSessions([tokens(SESSION, 'old')], send)).toBe(true);
});

it.each<[string, Answer[]]>([
  ['there is no answer', [new Error('fetch failed')]],
  [
    'the server fails',
    [new Response('', { status: 503 }), new Response('', { status: 503 })],
  ],
  [
    'the saved token was already used',
    [refuse(403, 'bad_jwt'), refuse(400, 'refresh_token_already_used')],
  ],
  [
    'the renewed token is refused',
    [
      refuse(403, 'bad_jwt'),
      Response.json({ access_token: 'renewed' }),
      refuse(403, 'bad_jwt'),
    ],
  ],
])('does not claim the end when %s', async (_name, answers) => {
  const { send } = transport(...answers);

  expect(await endSessions([tokens(SESSION, 'old')], send)).toBe(false);
});

it('still ends the other sessions when one fails', async () => {
  const { asked, send } = transport(
    new Error('fetch failed'),
    new Response(null, { status: 204 })
  );

  expect(
    await endSessions([tokens(SESSION, 'a'), tokens(OTHER, 'b')], send)
  ).toBe(false);
  expect(asked).toHaveLength(2);
});
