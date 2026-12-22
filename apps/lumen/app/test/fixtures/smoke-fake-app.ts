// Stands in for `src/cli.ts` in a throwaway repository, so test/smoke.sh can be
// run against an app state chosen by the test. It reads `state.json` next to
// `src/` and appends every run and request to `calls.log` there.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type State = {
  /**
   * serve: answer normally; link-then-exit: print the link and die; hang: never answer GET /;
   * unavailable: answer every request at once with 503.
   */
  start: 'serve' | 'link-then-exit' | 'hang' | 'unavailable';
  keys: unknown;
  meta: unknown;
};

const root = join(import.meta.dir, '..');
const state = JSON.parse(readFileSync(join(root, 'state.json'), 'utf8')) as State;
const log = (entry: Record<string, unknown>) =>
  appendFileSync(join(root, 'calls.log'), `${JSON.stringify(entry)}\n`);
const args = process.argv.slice(2);
log({ argv: args, keychain: process.env.LUMEN_KEYCHAIN ?? null, pid: process.pid });

if (args[0] === 'keys' && args[1] === 'store' && args[2] === 'file') {
  console.log('Keys are kept in the key file.');
  process.exit(0);
}
if (args[0] !== 'start') process.exit(1);

const token = crypto.randomUUID().replaceAll('-', '');
writeFileSync(join(process.env.LUMEN_HOME ?? '', 'session-token'), token, { mode: 0o600 });
log({ token });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    log({
      request: `${request.method} ${path}`,
      withToken: request.headers.has('x-lumen-token'),
      poisoned: request.headers.has('x-poison'),
    });
    if (state.start === 'hang') return new Promise<Response>(() => {});
    if (state.start === 'unavailable') return new Response('unavailable', { status: 503 });
    if (path === '/') return new Response('<title>Lumen</title>', { headers: { 'content-type': 'text/html' } });
    if (request.headers.get('x-lumen-token') !== token) return json({ error: 'unauthorized' }, 401);
    if (path === '/api/keys') return json(state.keys);
    if (path === '/api/meta') return json(state.meta);
    return json({ error: 'not_in_fake' }, 500);
  },
});
console.log(`Lumen is running at http://127.0.0.1:${server.port}/#token=${token}`);
if (state.start === 'link-then-exit') {
  console.error(`failed after printing http://127.0.0.1:${server.port}/#token=${token}`);
  await Bun.sleep(100);
  process.exit(3);
}
