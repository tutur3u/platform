import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import test, { type TestContext } from 'node:test';
import { openReturn } from '../src/main/native-login/listener.ts';

const CODE = 'c'.repeat(43);
const STATE = 's'.repeat(43);

async function open(t: TestContext) {
  const back = await openReturn(STATE, 'en');
  t.after(back.close);
  const at = `http://127.0.0.1:${back.port}`;
  let given: string | null | undefined;
  void back.code.then((code) => (given = code));
  return { ...back, at, given: () => given };
}

/** One request, written by hand, so that nothing corrects it on the way. */
const raw = (port: number, text: string, host = '127.0.0.1') =>
  new Promise<string>((resolve, reject) => {
    const socket = connect(port, host, () => socket.write(text));
    let said = '';
    socket.on('data', (part) => (said += part.toString()));
    socket.once('error', reject);
    socket.once('close', () => resolve(said));
  });

test('the right answer comes in once, and then nobody listens', async (t) => {
  const { at, code, port } = await open(t);
  const answer = await fetch(`${at}/signed-in?code=${CODE}&state=${STATE}`);
  assert.equal(answer.status, 200);
  assert.equal(await code, CODE);
  const page = await answer.text();
  assert.doesNotMatch(page, /cccc|ssss|<script|https?:/);
  const { headers } = answer;
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.match(
    headers.get('content-security-policy') ?? '',
    /^default-src 'none'; style-src 'sha256-[\w+/=]+';/
  );
  assert.equal(headers.get('access-control-allow-origin'), null);
  await assert.rejects(raw(port, 'GET / HTTP/1.1\r\n\r\n'), /ECONNREFUSED/);
});

test('the page speaks the language of the app', async (t) => {
  const back = await openReturn(STATE, 'vi');
  t.after(back.close);
  const answer = await fetch(
    `http://127.0.0.1:${back.port}/signed-in?code=${CODE}&state=${STATE}`
  );
  assert.match(await answer.text(), /lang="vi".*Tiếp tục trong Tuturuuu/s);
});

test('whatever is not the answer gets a 404 and changes nothing', async (t) => {
  const { at, code, given, port } = await open(t);
  const right = `code=${CODE}&state=${STATE}`;
  for (const path of [
    '/',
    '/favicon.ico',
    '/signed-in',
    `/signed-in/?${right}`,
    `/Signed-in?${right}`,
    `/signed-in?code=${CODE}`,
    `/signed-in?code=${CODE}&state=${'x'.repeat(43)}`,
    `/signed-in?code=short&state=${STATE}`,
    `/signed-in?${right}&state=${STATE}`,
    `/signed-in?${right}&more=1`,
    `/signed-in?code=${CODE}%0A&state=${STATE}`,
  ]) {
    const answer = await fetch(at + path);
    assert.equal(answer.status, 404, path);
    assert.equal(await answer.text(), '', path);
  }
  for (const method of ['POST', 'PUT', 'OPTIONS', 'HEAD', 'DELETE']) {
    const answer = await fetch(`${at}/signed-in?${right}`, { method });
    assert.equal(answer.status, 404, method);
    assert.equal(answer.headers.get('access-control-allow-origin'), null);
  }
  for (const host of [
    'localhost:' + port,
    '127.0.0.1',
    'example.org:' + port,
    `127.0.0.1:${port}.example.org`,
  ]) {
    const head = `GET /signed-in?${right} HTTP/1.1\r\nHost: ${host}\r\n\r\n`;
    assert.match(await raw(port, head), /^HTTP\/1\.1 404 /, host);
  }
  const whole = `GET http://127.0.0.1:${port}/signed-in?${right} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`;
  assert.match(await raw(port, whole), /^HTTP\/1\.1 404 /);
  assert.match(await raw(port, 'nonsense\r\n\r\n'), /^HTTP\/1\.1 400 /);
  assert.equal(given(), undefined);
  // The real answer still arrives after all of that.
  assert.equal((await fetch(`${at}/signed-in?${right}`)).status, 200);
  assert.equal(await code, CODE);
});

test('two at once: exactly one counts', async (t) => {
  const { at, code } = await open(t);
  const other = 'd'.repeat(43);
  const answers = await Promise.allSettled(
    [CODE, other].map((one) =>
      fetch(`${at}/signed-in?code=${one}&state=${STATE}`)
    )
  );
  const good = answers.filter(
    (one) => one.status === 'fulfilled' && one.value.status === 200
  );
  assert.equal(good.length, 1);
  assert.match((await code) ?? '', /^(c{43}|d{43})$/);
});

test('closed, the port refuses, also somebody who holds a line open', async (t) => {
  const { close, code, port } = await open(t);
  const held = raw(port, 'GET /signed-in HTTP/1.1\r\n').catch(() => '');
  await new Promise((resolve) => setTimeout(resolve, 50));
  close();
  assert.equal(await code, null);
  assert.equal(await held, '');
  await assert.rejects(raw(port, 'GET / HTTP/1.1\r\n\r\n'), /ECONNREFUSED/);
});

test('only this computer reaches it, and each one has a port of its own', async (t) => {
  const [one, two] = [await open(t), await open(t)];
  assert.notEqual(one.port, two.port);
  const others = Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && !net.internal && net.family === 'IPv4')
    .map((net) => net?.address ?? '');
  for (const host of ['::1', ...others])
    await assert.rejects(raw(one.port, 'GET / HTTP/1.1\r\n\r\n', host), host);
});
