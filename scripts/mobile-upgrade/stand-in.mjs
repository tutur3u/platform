/**
 * Stands in for the sign-in services on the runner. It accepts any password,
 * knows one made-up person and records every request it receives. It runs in a
 * process of its own, because the test blocks while it waits for the device.
 */
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { madeUpSession } from './flutter-state.mjs';

const CORS = { 'access-control-allow-origin': '*' };
// The app refuses a session that belongs to someone else than its sign-in.
const PERSON = randomUUID();
const WORKSPACE = {
  id: randomUUID(),
  name: 'Made-up workspace',
  personal: true,
  created_at: '2026-01-01T00:00:00.000Z',
};
// Answers the security check at once, in place of Cloudflare's script.
const TURNSTILE = `window.turnstile = { render: function (place, config) {
  setTimeout(function () { config.callback('stand-in-token'); }, 0);
} };
window.start && window.start();`;

export function answer(method, url) {
  const { pathname, searchParams } = url;
  const json = (body, status = 200) => ({ status, body: JSON.stringify(body) });
  const session = () => JSON.parse(madeUpSession({ person: PERSON }));
  switch (`${method} ${pathname}`) {
    case 'GET /turnstile/v0/api.js':
      return { status: 200, type: 'text/javascript', body: TURNSTILE };
    case 'POST /api/v1/auth/password-login':
      return json({ session: session() });
    case 'POST /auth/v1/token':
      return searchParams.get('grant_type') === 'refresh_token'
        ? json(session())
        : json({ error: 'not provided here' }, 400);
    case 'POST /auth/v1/logout':
      return { status: 204, body: '' };
    case 'GET /api/v1/workspaces':
      return json([WORKSPACE]);
    case 'GET /api/v1/users/me/tasks':
      return json({ overdue: [], today: [], upcoming: [] });
    default:
      return json({ error: 'not provided here' }, 404);
  }
}

/** Which sessions each recorded sign-out ended. Without a scope: all. */
export const signOutScopes = (requests) =>
  requests
    .map((line) => line.split(' '))
    .filter(([method]) => method === 'POST')
    .map(([, address]) => new URL(address))
    .filter(({ pathname }) => pathname === '/auth/v1/logout')
    .map(({ searchParams }) => searchParams.get('scope') ?? 'global');

function serve(log) {
  const folder = path.join(process.env.RUNNER_TEMP, 'mobile-upgrade');
  const server = createServer(
    {
      key: readFileSync(path.join(folder, 'stand-in.key')),
      cert: readFileSync(path.join(folder, 'stand-in.pem')),
    },
    (request, response) => {
      request.resume();
      const url = new URL(request.url, `https://${request.headers.host}`);
      const reply = answer(request.method, url);
      appendFileSync(log, `${request.method} ${url.href} ${reply.status}\n`);
      response.writeHead(reply.status, {
        ...CORS,
        'content-type': reply.type ?? 'application/json',
        'x-request-id': randomBytes(8).toString('hex'),
      });
      response.end(reply.body);
    }
  );
  server.on('tlsClientError', (error) =>
    appendFileSync(log, `refused connection: ${error.message}\n`)
  );
  server.listen(443, '127.0.0.1', () => process.send('ready'));
}

export async function startStandIn(log) {
  writeFileSync(log, '');
  const child = fork(fileURLToPath(import.meta.url), [log]);
  await new Promise((resolve, reject) => {
    child.once('message', resolve);
    child.once('exit', (code) =>
      reject(new Error(`The stand-in services ended with ${code}.`))
    );
  });
  return {
    requests: () => readFileSync(log, 'utf8').split('\n').filter(Boolean),
    stop: () => child.kill(),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) serve(process.argv[2]);
