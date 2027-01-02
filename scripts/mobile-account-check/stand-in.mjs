/**
 * Stands in for every service the app talks to while two made-up people use
 * the same phone. It records each request with its time and account.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

export const PORT = 8787;
/** Two words that no screen of the app contains and OCR does not confuse. */
export const PEOPLE = {
  first: { word: 'Zebra', email: 'zebra@example.invalid' },
  second: { word: 'Mountain', email: 'mountain@example.invalid' },
};
export const LISTS = ['/api/v1/workspaces', '/api/v1/users/me/tasks'];
/** Lets a phone reuse a list, so that reuse for the wrong person would show. */
const CACHEABLE = 'private, max-age=60';

// Answers the security check at once, in place of the provider's script.
const SECURITY_CHECK = `window.turnstile = { render: function (place, config) {
  setTimeout(function () { config.callback('stand-in-token'); }, 0);
} };
window.start();`;

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

function madeUpSession(id, email) {
  const issued = Math.floor(Date.now() / 1000);
  const lifetime = 24 * 60 * 60;
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    aud: 'authenticated',
    role: 'authenticated',
    aal: 'aal1',
    session_id: randomUUID(),
    sub: id,
    email,
    iat: issued,
    exp: issued + lifetime,
  })}`;
  const signature = createHmac('sha256', randomBytes(32))
    .update(body)
    .digest('base64url');
  const created = new Date().toISOString();
  return {
    access_token: `${body}.${signature}`,
    token_type: 'bearer',
    expires_in: lifetime,
    expires_at: issued + lifetime,
    refresh_token: randomBytes(12).toString('base64url'),
    user: {
      id,
      aud: 'authenticated',
      role: 'authenticated',
      email,
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
      created_at: created,
      updated_at: created,
    },
  };
}

function listOf(path, { word }) {
  if (path === '/api/v1/workspaces') {
    return [
      {
        id: randomUUID(),
        name: `${word} team`,
        personal: false,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ];
  }
  return {
    overdue: [],
    today: [],
    upcoming: [{ id: randomUUID(), name: `${word} plan`, priority: 'normal' }],
  };
}

async function bodyOf(request) {
  let text = '';
  request.setEncoding('utf8');
  for await (const part of request) text += part;
  return text;
}

/**
 * `mixUp` gives the second person the first one's lists. `holdMs` delays the
 * second person's lists: whatever the app still shows meanwhile stays on
 * screen long enough to be read. `onStep` handles what the UI test reports.
 * `answerFirst` can answer in place of this server; `drop` ends a connection.
 */
export async function startStandIn({
  port = PORT,
  mixUp = false,
  holdMs = 5000,
  onStep = async () => {},
  answerFirst = () => null,
} = {}) {
  const log = [];
  const refreshTokens = new Map();
  const accessTokens = new Map();
  const ids = { first: randomUUID(), second: randomUUID() };
  const open = (person) => {
    const session = madeUpSession(ids[person], PEOPLE[person].email);
    refreshTokens.set(session.refresh_token, person);
    accessTokens.set(session.access_token, person);
    return session;
  };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function answer(request, url) {
    const body = await bodyOf(request);
    const route = `${request.method} ${url.pathname}`;
    if (request.method === 'POST' && url.pathname.startsWith('/check/')) {
      await onStep(url.pathname.slice('/check/'.length), body);
      return { status: 204 };
    }
    const token = /^Bearer (.+)$/u.exec(
      request.headers.authorization ?? ''
    )?.[1];
    let person = accessTokens.get(token) ?? null;
    const entry = {
      at: Date.now(),
      route,
      scope: url.searchParams.get('scope'),
      person,
    };
    log.push(entry);
    const json = (value, status = 200) => ({
      status,
      type: 'application/json',
      body: JSON.stringify(value),
    });
    const sent = () => {
      try {
        return JSON.parse(body);
      } catch {
        return {};
      }
    };
    const special = answerFirst({
      request,
      url,
      sent: sent(),
      person,
      json,
    });
    if (special) return special;
    if (route === 'GET /turnstile/v0/api.js')
      return { status: 200, type: 'text/javascript', body: SECURITY_CHECK };
    if (route === 'POST /api/v1/auth/password-login') {
      const { email, captchaToken } = sent();
      person = Object.keys(PEOPLE).find((key) => PEOPLE[key].email === email);
      if (!person || captchaToken !== 'stand-in-token')
        return json({ error: 'unknown' }, 401);
      entry.person = person;
      return json({ session: open(person) });
    }
    if (route === 'POST /auth/v1/token') {
      person = refreshTokens.get(sent().refresh_token);
      if (!person) return json({ error: 'invalid_grant' }, 400);
      entry.person = person;
      return json(open(person));
    }
    if (route === 'POST /auth/v1/logout') return { status: 204 };
    if (request.method === 'GET' && LISTS.includes(url.pathname)) {
      if (!person) return json({ error: 'unknown' }, 401);
      if (person === 'second') await wait(holdMs);
      entry.answeredAt = Date.now();
      const owner = mixUp ? 'first' : person;
      return {
        ...json(listOf(url.pathname, PEOPLE[owner])),
        cache: CACHEABLE,
      };
    }
    return json({ error: 'not provided here' }, 404);
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    answer(request, url)
      .catch((error) => {
        console.error(error);
        return { status: 500 };
      })
      .then(({ drop, status, type, body = '', cache = 'no-store' }) => {
        if (drop) return void request.socket.destroy();
        if (response.destroyed) return;
        response.writeHead(status, {
          'Cache-Control': cache,
          ...(type && { 'Content-Type': type }),
        });
        response.end(body);
      });
  });
  // The UI test keeps one connection open while a recording starts.
  server.requestTimeout = 0;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    log,
    open,
    port: server.address().port,
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
