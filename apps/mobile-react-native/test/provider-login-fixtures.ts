// The real auth client and sign-in rules over a scripted server, whose answers
// have the shape of the mobile provider-login endpoint. Synthetic values only.
import {
  type AccountUser,
  type AuthResult,
  PASSWORD_LOGIN_PATH,
  TuturuuuAuthService,
} from '../src/auth/auth-service';
import type { IdentityAnswer } from '../src/auth/provider-identity';
import { revokeSession } from '../src/auth/revoke-session';
import { FakeIdentity, headersOf, json, type FakeResponse } from './fakes';
import { build, jwt, KEY, now, stored } from './session-fixtures';

export const nonce = 'n'.repeat(43);
export const token = (extra: object = {}): IdentityAnswer => ({
  outcome: 'token',
  idToken: jwt({ iss: 'https://accounts.google.com' }),
  nonce,
  ...extra,
});
export const factors = [{ id: 'f-1', status: 'verified', factor_type: 'totp' }];
export const refusal = (code: string, status: number, extra: object = {}) =>
  json({ error: 'synthetic', code, ...extra }, status);

/** `extra` is the account; with a factor it needs a second step. */
export function setup(extra: object = {}) {
  const session = stored(now() + 3600, extra);
  const signedIn = (): FakeResponse =>
    json({
      success: true,
      session: {
        access_token: session.access_token,
        expires_at: session.expires_at,
        expires_in: session.expires_in,
        refresh_token: session.refresh_token,
        token_type: session.token_type,
      },
      mobile_client: { token: 'client', expires_at: 3 },
    });
  /** Holds the auth server's answers while set. */
  const gate: { wait: Promise<void> | null } = { wait: null };
  /** Answers of the auth server for one code each, before the right one. */
  const wrongCodes: Response[] = [];
  const t = build(null, async (url) => {
    if (url.includes('/logout')) return new Response(null, { status: 204 });
    await gate.wait;
    const wrong = url.includes('/verify') && wrongCodes.shift();
    if (wrong) return wrong;
    const body = url.includes('/verify')
      ? stored(now() + 3600, extra, 'aal2')
      : url.includes('/challenge')
        ? { id: 'c-1', type: 'totp', expires_at: now() + 60 }
        : session;
    return new Response(JSON.stringify(body), {
      headers: { 'content-type': 'application/json' },
    });
  });
  const answers = { provider: signedIn, password: signedIn };
  const sent: { path: string; init: RequestInit }[] = [];
  /** Holds the platform's answers while set. */
  const platform: { wait: Promise<void> | null } = { wait: null };
  const identity = new FakeIdentity();
  /** The sign-outs of sessions the app never opened. */
  const revoked: { url: string; init: RequestInit }[] = [];
  const revocation = {
    answer: async () => new Response(null, { status: 204 }),
  };
  identity.next = token();
  const auth = new TuturuuuAuthService({
    session: t.backend,
    apiBase: 'https://platform.example.test',
    locale: 'vi',
    identity,
    revoke: revokeSession(
      'https://db.example.test/auth/v1',
      'publishable',
      async (url, init) => {
        revoked.push({ url, init });
        return revocation.answer();
      }
    ),
    fetch: async (url, init) => {
      const path = url.replace('https://platform.example.test', '');
      sent.push({ path, init });
      await platform.wait;
      const answer = (
        path === PASSWORD_LOGIN_PATH ? answers.password : answers.provider
      )();
      return {
        status: answer.status,
        headers: headersOf(answer.headers),
        text: async () => answer.body,
      } as Response;
    },
  });
  const users: (AccountUser | null)[] = [];
  auth.onUserChange((user) => users.push(user));
  const bodies = () => sent.map(({ init }) => JSON.parse(String(init.body)));
  return {
    ...t,
    /** What the auth server answers with. */
    session,
    auth,
    identity,
    users,
    sent,
    bodies,
    answers,
    gate,
    platform,
    revoked,
    revocation,
    wrongCodes,
  };
}

export function hold(target: { wait: Promise<void> | null }) {
  let release = () => {};
  target.wait = new Promise((resolve) => {
    release = resolve;
  });
  return () => {
    target.wait = null;
    release();
  };
}
export const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((resolve) => setTimeout(resolve, 1));
};
export const failure = (result: AuthResult) =>
  result.status === 'failed' ? result.failure : result.status;

/** Nobody is signed in, now or after the app restarts. */
export function expectClosed(t: ReturnType<typeof setup>) {
  expect(t.users.filter(Boolean)).toEqual([]);
  expect(t.auth.currentUser).toBeNull();
  expect(t.backend.currentSession).toBeNull();
  expect(t.items.has(KEY)).toBe(false);
}
