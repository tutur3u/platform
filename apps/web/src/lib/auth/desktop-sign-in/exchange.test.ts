import { randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { issueCode } from './code';
import { DESKTOP_EXCHANGE_PATH, exchangeDesktopSignIn } from './exchange';
import { appKeyName, hash, proofHash } from './proof';

const mocks = vi.hoisted(() => ({
  store: new Map<string, string>(),
  assert: vi.fn(),
  allowed: vi.fn(),
  active: vi.fn(),
  getUserById: vi.fn(),
  generateLink: vi.fn(),
  verifyOtp: vi.fn(),
  signOut: vi.fn(),
  setSession: vi.fn(),
  note: vi.fn(),
  mail: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/native-integrity', () => ({
  createAppleIntegrityVerifier: () => ({ assert: mocks.assert }),
}));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRatelimitRedisClient: async () => ({
    get: async (key: string) => mocks.store.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (mocks.store.has(key)) return null;
      mocks.store.set(key, value);
      return 'OK';
    },
    eval: async (script: string, [key = '']: string[], args: unknown[]) => {
      const old = mocks.store.get(key) ?? null;
      if (script.includes('GETDEL')) {
        mocks.store.delete(key);
        return old;
      }
      const [counter, publicKey, next, record] = args;
      const now = old === null ? null : JSON.parse(old);
      if (now?.counter !== counter || now.publicKey !== publicKey) return 0;
      if (Number(next) <= Number(counter)) return 0;
      mocks.store.set(key, String(record));
      return 1;
    },
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      admin: {
        getUserById: mocks.getUserById,
        generateLink: mocks.generateLink,
      },
    },
  }),
  createDetachedClient: () => ({
    auth: { verifyOtp: mocks.verifyOtp, signOut: mocks.signOut },
  }),
  createClient: async () => ({ auth: { setSession: mocks.setSession } }),
}));
vi.mock('../sign-in-handoff', async (original) => ({
  ...(await original<typeof import('../sign-in-handoff')>()),
  isSignInSessionActive: mocks.active,
}));
vi.mock('@tuturuuu/email-service', () => ({ sendSystemEmail: mocks.mail }));
vi.mock('next-intl/server', () => ({
  getTranslations:
    async () =>
    (key: string, given = {}) =>
      [key, ...Object.values(given)].join(' '),
}));
vi.mock('./store', () => ({
  mayExchange: mocks.allowed,
  noteMadeSession: mocks.note,
}));
vi.mock('./channels', async (original) => {
  const actual = await original<typeof import('./channels')>();
  Object.assign(actual.channels.dev, { versions: ['fixture'] });
  return actual;
});

const digest = () => randomBytes(32).toString('base64url');
const userId = randomUUID();
const madeId = randomUUID();
const person = {
  id: userId,
  email: 'made.up@tuturuuu.com',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  identities: [{ provider: 'google' }],
  app_metadata: {},
};
const token = `x.${Buffer.from(JSON.stringify({ session_id: madeId })).toString('base64url')}.x`;

const call = (body: object, extra = {}) =>
  new Request(`https://tuturuuu.com${DESKTOP_EXCHANGE_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extra },
    body: JSON.stringify(body),
  });

async function approved(isProven = true) {
  const verifier = digest();
  const values = {
    attempt: digest(),
    channel: 'dev' as const,
    version: 'fixture',
    installation: isProven ? digest() : null,
    challenge: hash(verifier),
    state: digest(),
    port: 50123,
    way: 'google' as const,
    startedAt: Date.now(),
  };
  const key = { publicKey: 'public', counter: 4 };
  const { installation, state } = values;
  if (installation)
    mocks.store.set(appKeyName('dev', installation), JSON.stringify(key));
  const person = { userId, sessionId: randomUUID() };
  const code = await issueCode(values, person, 'en');
  return {
    values,
    body: {
      ...{ code, verifier, state },
      ...(installation && { installation, assertion: digest() }),
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.store.clear();
  mocks.allowed.mockResolvedValue(true);
  mocks.assert.mockResolvedValue(5);
  mocks.active.mockResolvedValue(true);
  mocks.getUserById.mockResolvedValue({ data: { user: person }, error: null });
  mocks.generateLink.mockResolvedValue({
    data: { user: person, properties: { hashed_token: 'link' } },
    error: null,
  });
  mocks.verifyOtp.mockResolvedValue({
    data: {
      session: { user: person, access_token: token, refresh_token: 'refresh' },
    },
    error: null,
  });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.setSession.mockResolvedValue({ error: null });
  mocks.mail.mockResolvedValue({ success: true });
});

it('gives the app its own session once, and never in the text', async () => {
  const { body, values } = await approved();
  const answer = await exchangeDesktopSignIn(call(body));
  expect(answer.status).toBe(200);
  expect(await answer.text()).toBe('{"success":true}');
  expect(answer.headers.get('cache-control')).toBe('private, no-store');
  expect(mocks.assert).toHaveBeenCalledWith(
    expect.objectContaining({
      counter: 4,
      requestHash: proofHash(
        'exchange',
        DESKTOP_EXCHANGE_PATH,
        values,
        body.code
      ),
    })
  );
  expect(mocks.note.mock.calls[0]?.slice(0, 2)).toEqual([userId, madeId]);
  expect(mocks.note.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.setSession.mock.invocationCallOrder[0] ?? 0
  );
  expect(mocks.signOut).not.toHaveBeenCalled();

  expect((await exchangeDesktopSignIn(call(body))).status).toBe(403);
  expect(mocks.verifyOtp).toHaveBeenCalledOnce();
});

it('lets only one of two answers at the same moment through', async () => {
  const { body } = await approved();
  const answers = await Promise.all(
    [0, 1].map(() => exchangeDesktopSignIn(call(body)))
  );
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 403]);
  expect(mocks.verifyOtp).toHaveBeenCalledOnce();
});

it.each(['verifier', 'state', 'installation'] as const)(
  'refuses another %s and uses the code up',
  async (name) => {
    const { body } = await approved();
    const wrong = call({ ...body, [name]: digest() });
    expect((await exchangeDesktopSignIn(wrong)).status).toBe(403);
    expect((await exchangeDesktopSignIn(call(body))).status).toBe(403);
    expect(mocks.assert).not.toHaveBeenCalled();
    expect(mocks.generateLink).not.toHaveBeenCalled();
  }
);

it('needs no proof where the channel asks for none', async () => {
  const { body } = await approved(false);
  const answer = await exchangeDesktopSignIn(
    call(body, { 'sec-fetch-site': 'none' })
  );
  expect(answer.status).toBe(200);
  expect(mocks.assert).not.toHaveBeenCalled();
});

it('never takes a proof, or half of one, as none', async () => {
  for (const more of [
    { installation: digest(), assertion: digest() },
    { installation: digest() },
    { assertion: digest() },
  ]) {
    const { body } = await approved(false);
    const wrong = call({ ...body, ...more });
    expect((await exchangeDesktopSignIn(wrong)).status).toBe(403);
  }
  const { code, state, verifier } = (await approved()).body;
  const without = call({ code, state, verifier });
  expect((await exchangeDesktopSignIn(without)).status).toBe(403);
  expect(mocks.generateLink).not.toHaveBeenCalled();
});

it('tells the person by email before the app gets the session', async () => {
  const { body } = await approved(false);
  const agent = 'Mozilla/5.0 (Macintosh; Intel) <b>made up</b> Chrome/156';
  await exchangeDesktopSignIn(call(body, { 'user-agent': agent }));
  const [[mail] = []] = mocks.mail.mock.calls;
  expect(mail.recipients).toEqual({ to: [person.email] });
  const { html, text } = mail.content;
  expect(text).toContain('Tuturuuu (Dev) mail_mac');
  expect(text).toMatch(/\d:\d\d.* UTC/u);
  for (const words of [html, text]) {
    expect(words).toContain('settingsTab=sessions');
    for (const secret of ['made up', 'refresh', token, ...Object.values(body)])
      expect(words).not.toContain(secret);
  }
  expect(mocks.mail.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.setSession.mock.invocationCallOrder[0] ?? 0
  );
});

it('refuses a code after its minute', async () => {
  const { body } = await approved();
  vi.useFakeTimers({ now: Date.now() + 60_000 });
  expect((await exchangeDesktopSignIn(call(body))).status).toBe(403);
  expect(mocks.assert).not.toHaveBeenCalled();
});

it('refuses a page, a signed-in caller, too much and nonsense', async () => {
  const { body } = await approved();
  for (const extra of [
    { origin: 'https://tuturuuu.com' },
    { 'sec-fetch-site': 'same-origin' },
    { authorization: 'Bearer made-up' },
    { cookie: 'a=b' },
    { 'content-type': 'text/plain' },
  ])
    expect((await exchangeDesktopSignIn(call(body, extra))).status).toBe(403);
  const more = call({ ...body, userId });
  expect((await exchangeDesktopSignIn(more)).status).toBe(400);
  const long = call({ ...body, assertion: 'a'.repeat(30_000) });
  expect((await exchangeDesktopSignIn(long)).status).toBe(400);
  mocks.allowed.mockResolvedValueOnce(false);
  expect((await exchangeDesktopSignIn(call(body))).status).toBe(429);
  // None of these has touched the code.
  expect((await exchangeDesktopSignIn(call(body))).status).toBe(200);
});

it('refuses a wrong, missing or repeated proof', async () => {
  const wrong = await approved();
  mocks.assert.mockRejectedValueOnce(new Error('made up'));
  expect((await exchangeDesktopSignIn(call(wrong.body))).status).toBe(403);
  const gone = await approved();
  mocks.store.delete(appKeyName('dev', gone.values.installation ?? ''));
  expect((await exchangeDesktopSignIn(call(gone.body))).status).toBe(403);
  const repeated = await approved();
  mocks.assert.mockResolvedValueOnce(4);
  expect((await exchangeDesktopSignIn(call(repeated.body))).status).toBe(403);
  expect(mocks.generateLink).not.toHaveBeenCalled();
});

it('refuses when the browser signed out or the account changed', async () => {
  const out = await approved();
  mocks.active.mockResolvedValueOnce(false);
  expect((await exchangeDesktopSignIn(call(out.body))).status).toBe(403);
  for (const change of [
    { email: 'outside@example.org' },
    { email_confirmed_at: null },
    { id: randomUUID() },
  ]) {
    const { body } = await approved();
    const user = { ...person, ...change };
    mocks.getUserById.mockResolvedValueOnce({ data: { user }, error: null });
    expect((await exchangeDesktopSignIn(call(body))).status).toBe(403);
  }
  expect(mocks.generateLink).not.toHaveBeenCalled();
});

it('ends a session that it can not hand over', async () => {
  const breaks = [
    () => mocks.note.mockRejectedValueOnce(new Error('made up')),
    () => mocks.setSession.mockResolvedValueOnce({ error: new Error('no') }),
    () => mocks.mail.mockResolvedValueOnce({ success: false }),
    () => mocks.mail.mockRejectedValueOnce(new Error('made up')),
    () =>
      mocks.verifyOtp.mockResolvedValueOnce({
        data: {
          session: {
            user: { id: randomUUID() },
            access_token: token,
            refresh_token: 'refresh',
          },
        },
        error: null,
      }),
  ];
  for (const [index, happen] of breaks.entries()) {
    const { body } = await approved();
    happen();
    expect((await exchangeDesktopSignIn(call(body))).status).toBe(503);
    expect(mocks.signOut).toHaveBeenCalledTimes(index + 1);
  }
  expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
});

it('logs a fixed word and nothing of the request', async () => {
  const { body } = await approved();
  await exchangeDesktopSignIn(call({ ...body, state: digest() }));
  expect(vi.mocked(console.warn).mock.calls).toEqual([
    ['[desktop-sign-in]', { part: 'exchange', reason: 'another-attempt' }],
  ]);
});
