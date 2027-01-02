import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { TestContext } from 'node:test';
import type { Way } from '../src/main/native-login/browser.ts';
import {
  BaseWindow,
  FakeContents,
  seen,
  session,
  shell,
  View,
} from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { showLogin } = await import('../src/main/native-login/panel.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

type Decide = (
  details: { url: string },
  answer: (given: { cancel?: boolean }) => void
) => void;

/** The store of one try, and the website behind it. */
class Store {
  readonly name: string;
  readonly website: (path: string, init?: RequestInit) => Promise<Response>;
  #cookies: object[] = [];
  cookies = { get: async () => this.#cookies };
  cleared = 0;
  decide: Decide = () => {};
  webRequest = {
    onBeforeRequest: (decide: Decide) => void (this.decide = decide),
  };
  constructor(name: string, website: Store['website']) {
    this.name = name;
    this.website = website;
  }
  fetch = (address: string, init?: RequestInit) =>
    this.website(new URL(address).pathname, init);
  /** As after an answer of the website that carries a session. */
  signIn(email: string) {
    const part = (of: object) =>
      Buffer.from(JSON.stringify(of)).toString('base64url');
    const claims = { sub: 'person', session_id: 'session', email };
    const access_token = `${part({})}.${part(claims)}.x`;
    const value = `base64-${part({ access_token })}`;
    this.#cookies = [{ name: 'sb-test-auth-token', value, path: '/' }];
  }
  async clearStorageData() {
    this.cleared += 1;
  }
  /** Whether a request to this address may leave. */
  lets(url: string): boolean {
    let isLet = false;
    this.decide({ url }, ({ cancel }) => (isLet = !cancel));
    return isLet;
  }
}

export const said = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
export const tick = () => new Promise((resolve) => setImmediate(resolve));
const FORM = 'data:text/html;charset=utf-8,form';
export const GIVEN = { identifier: 'person', password: 'made up' };
export const DONE = () => said({ currentLevel: 'aal1', nextLevel: 'aal1' });
export const LEFT = () => said({ code: 'MFA_REQUIRED' }, 403);
export const LOGIN = '/api/v1/auth/password-login';
export const LEVEL = '/api/auth/mfa/totp/assurance-level';
export const CODE = '/api/v1/auth/mfa/totp/complete';
export const SIGN_OUT = '/api/auth/logout';

/** The form in a window, with a website behind it that says what it is given. */
export async function openForm(t: TestContext, ways: readonly Way[] = []) {
  const stores: Store[] = [];
  const asked: string[] = [];
  const inits: RequestInit[] = [];
  const bodies: unknown[] = [];
  /** All that the app told the page, in order. */
  const sent: unknown[][] = [];
  const answers: (Response | Promise<Response>)[] = [];
  t.mock.method(session, 'fromPartition', ((name: string) => {
    const store = new Store(name, async (path, init = {}) => {
      asked.push(path);
      inits.push(init);
      if (typeof init.body === 'string') bodies.push(JSON.parse(init.body));
      const next = answers.shift();
      if (!next) throw new Error('No connection');
      return next;
    });
    stores.push(store);
    return store;
  }) as never);
  const opened: string[] = [];
  t.mock.method(shell, 'openExternal', (async (url: string) => {
    opened.push(url);
  }) as never);
  // What the check on the website gives.
  Object.assign(FakeContents.prototype, {
    executeJavaScript: async () => 'token',
  });
  const window = new BaseWindow();
  const stage = Object.assign(new View(), {
    on() {},
    removeListener() {},
  });
  const did: string[] = [];
  const taken: unknown[] = [];
  const answer: { isTaken: boolean | Promise<boolean> } = { isTaken: true };
  t.mock.method(FakeContents.prototype, 'send', ((...given: unknown[]) => {
    sent.push(given);
  }) as never);
  const login = showLogin(
    stage as never,
    window as never,
    FORM,
    'en',
    ways,
    {
      async accept(from) {
        taken.push(from);
        return answer.isTaken;
      },
      website: () => void did.push('website'),
    },
    () => void did.push('closed')
  );
  const page = seen.contents.at(-1);
  assert.ok(page);
  await tick();
  const from = { senderFrame: page.mainFrame };
  const submit = (action: unknown, given?: unknown, event: object = from) =>
    page.ipc.handlers.get('native-login:submit')?.(event, action, given);
  const press = (name: string, event: object = from) =>
    page.ipc.emit(`native-login:${name}`, event);
  t.after(() => login.close());
  return {
    ...{ answer, answers, asked, bodies, did, from, inits, login, opened },
    ...{ page, press, sent, setLocked },
    ...{ stage, stores, submit, taken, window },
  };
}
