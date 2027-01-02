import { randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPageApproval } from '../sign-in-handoff';
import { approveDesktopSignIn } from './approve';
import { attemptKey } from './attempt';
import { useCode } from './code';
import { DESKTOP_APPROVE_PATH, DESKTOP_SIGN_IN_ORIGIN } from './config';

const mocks = vi.hoisted(() => ({
  store: new Map<string, string>(),
  session: vi.fn(),
  made: vi.fn(),
  press: vi.fn(),
  approve: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRatelimitRedisClient: async () => ({
    get: async (key: string) => mocks.store.get(key) ?? null,
    set: async (key: string, value: string) => {
      mocks.store.set(key, value);
      return 'OK';
    },
    eval: async (_script: string, [key = '']: string[]) => {
      const old = mocks.store.get(key) ?? null;
      mocks.store.delete(key);
      return old;
    },
  }),
}));
// Stands in for the signature, which has tests of its own.
vi.mock('@tuturuuu/utils/signed-access-token', () => ({
  createSignedAccessToken: (key: string, claims: object) => ({
    token: JSON.stringify({ key, claims }),
  }),
  verifySignedAccessToken: (key: string, value: string) => {
    const given = value.startsWith('{') ? JSON.parse(value) : null;
    return given?.key === key ? given.claims : null;
  },
}));
vi.mock('@/legacy-api-routes/auth/logout/route', () => ({
  POST: mocks.signOut,
}));
vi.mock('./browser-session', () => ({ readBrowserSignIn: mocks.session }));
vi.mock('./store', () => ({
  isMadeSession: mocks.made,
  mayPress: mocks.press,
  mayApprove: mocks.approve,
}));
vi.mock('./channels', async (original) => {
  const actual = await original<typeof import('./channels')>();
  Object.assign(actual.channels.dev, { versions: ['fixture'] });
  return actual;
});
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

const digest = () => randomBytes(32).toString('base64url');
const person = {
  userId: randomUUID(),
  sessionId: randomUUID(),
  email: 'made.up@tuturuuu.com',
};
const ready = { status: 'ready', signIn: person };

function begin() {
  const values = {
    attempt: digest(),
    channel: 'dev' as const,
    version: 'fixture',
    installation: digest(),
    challenge: digest(),
    state: digest(),
    port: 50123,
    way: 'google' as const,
    startedAt: Date.now(),
  };
  mocks.store.set(attemptKey(values.attempt), JSON.stringify(values));
  const approvalFor = (
    action: string,
    who: { userId: string; sessionId: string } = person
  ) =>
    createPageApproval(
      {
        purpose: 'desktop',
        userId: who.userId,
        sessionId: who.sessionId,
        values: { action, ...values },
      },
      600
    );
  return { values, approvalFor };
}

function press(fields: Record<string, string>, extra = {}) {
  return approveDesktopSignIn(
    new NextRequest(DESKTOP_SIGN_IN_ORIGIN + DESKTOP_APPROVE_PATH, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: DESKTOP_SIGN_IN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        ...extra,
      },
      body: new URLSearchParams(fields).toString(),
    })
  );
}

const codeIn = (html: string) => /[?&;]code=([\w-]{43})/.exec(html)?.[1] ?? '';

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.store.clear();
  mocks.session.mockResolvedValue(ready);
  mocks.made.mockResolvedValue(false);
  mocks.press.mockResolvedValue(true);
  mocks.approve.mockResolvedValue(true);
});

it('gives one code for one press, tied to the person and the attempt', async () => {
  const { values, approvalFor } = begin();
  const { attempt } = values;
  const fields = {
    action: 'continue',
    attempt,
    approval: approvalFor('continue'),
  };
  const answer = await press(fields);
  expect(answer.status).toBe(200);
  const html = await answer.text();
  expect(html).toContain('http://127.0.0.1:50123/signed-in?code=');
  expect(html).toContain(`state=${values.state}`);
  const code = codeIn(html);
  expect([...mocks.store.keys()].join()).not.toContain(code);

  expect((await press(fields)).status).toBe(403);
  const { userId, sessionId } = person;
  expect(await useCode(code)).toMatchObject({ ...values, userId, sessionId });
  expect(await useCode(code)).toBeNull();
});

it('gives one code for two presses at the same moment', async () => {
  const { values, approvalFor } = begin();
  const fields = {
    action: 'continue',
    attempt: values.attempt,
    approval: approvalFor('continue'),
  };
  const answers = await Promise.all([press(fields), press(fields)]);
  const codes = await Promise.all(answers.map((answer) => answer.text()));
  expect(codes.map(codeIn).filter(Boolean).length).toBe(1);
});

it('refuses a press that is not from this page, person or session', async () => {
  const { values, approvalFor } = begin();
  const other = begin();
  const { attempt } = values;
  const right = {
    action: 'continue',
    attempt,
    approval: approvalFor('continue'),
  };
  for (const approval of [
    'made up',
    approvalFor('again'),
    approvalFor('continue', { ...person, userId: randomUUID() }),
    approvalFor('continue', { ...person, sessionId: randomUUID() }),
    other.approvalFor('continue'),
  ])
    expect((await press({ ...right, approval })).status).toBe(403);
  for (const extra of [
    { origin: 'https://example.org' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-dest': 'iframe' },
    { authorization: 'Bearer made-up' },
  ])
    expect((await press(right, extra)).status).toBe(403);
  expect((await press({ ...right, more: '1' })).status).toBe(400);
  // None of these has used the attempt up.
  expect((await press(right)).status).toBe(200);
});

it('refuses a session of this flow, each limit and a broken store', async () => {
  const cases = [
    [() => mocks.made.mockResolvedValueOnce(true), 403],
    [() => mocks.press.mockResolvedValueOnce(false), 429],
    [() => mocks.approve.mockResolvedValueOnce(false), 429],
    [() => mocks.made.mockRejectedValueOnce(new Error('made up')), 503],
    [() => mocks.session.mockResolvedValueOnce({ status: 'refused' }), 403],
    [() => mocks.session.mockResolvedValueOnce({ status: 'not-offered' }), 403],
  ] as const;
  for (const [happen, status] of cases) {
    const { values, approvalFor } = begin();
    happen();
    const answer = await press({
      action: 'continue',
      attempt: values.attempt,
      approval: approvalFor('continue'),
    });
    expect(answer.status).toBe(status);
    expect(codeIn(await answer.text())).toBe('');
  }
});

it('makes no code for a sign-in that is too old or lacks the second step', async () => {
  for (const status of ['again', 'second-factor']) {
    const { values, approvalFor } = begin();
    mocks.session.mockResolvedValueOnce({ status, ...person });
    const answer = await press({
      action: 'continue',
      attempt: values.attempt,
      approval: approvalFor('continue'),
    });
    expect(answer.status).toBe(303);
    expect(new URL(answer.headers.get('location') ?? '').pathname).toBe(
      '/native-integrity/desktop-sign-in'
    );
  }
});

it('cancels whoever is signed in, and then nothing continues', async () => {
  const { values, approvalFor } = begin();
  const { attempt } = values;
  const answer = await press({ action: 'cancel', attempt });
  expect(answer.status).toBe(200);
  expect(await answer.text()).toContain('cancelled');
  expect(mocks.session).not.toHaveBeenCalled();
  const late = {
    action: 'continue',
    attempt,
    approval: approvalFor('continue'),
  };
  expect((await press(late)).status).toBe(403);
});

it('signs out of this browser only for "Sign in again"', async () => {
  const { values, approvalFor } = begin();
  mocks.session.mockResolvedValueOnce({ status: 'again', ...person });
  mocks.signOut.mockResolvedValueOnce(
    new NextResponse(null, { headers: { 'set-cookie': 'made-up=; Path=/' } })
  );
  const answer = await press({
    action: 'again',
    attempt: values.attempt,
    approval: approvalFor('again'),
  });
  expect(answer.status).toBe(303);
  expect(new URL(answer.headers.get('location') ?? '').pathname).toBe('/login');
  expect(answer.headers.getSetCookie()).toEqual(['made-up=; Path=/']);
  expect(mocks.signOut).toHaveBeenCalledOnce();
});
