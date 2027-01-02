import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { isCheckThere } =
  await import('../src/main/native-login/check-there.ts');

const never = new AbortController().signal;
type Sent = { address: string; init: RequestInit };
/**
 * Answers as `net.fetch` of Electron does. A redirect is followed unless the
 * request says otherwise, and then it is an error and never an answer.
 */
const website = (status: number | 'silent' | 'gone') => {
  const sent: Sent[] = [];
  const fetch = async (address: string, init: RequestInit) => {
    sent.push({ address, init });
    if (status === 'gone') throw new TypeError('net::ERR_CONNECTION_REFUSED');
    if (status === 'silent')
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason)
        )
      );
    if (status >= 300 && status < 400) {
      if (init.redirect === 'error')
        throw new TypeError("redirect policy was 'error'");
      if (init.redirect === 'manual')
        throw new TypeError('Redirect was cancelled');
      return new Response('the page it leads to');
    }
    return new Response(status === 204 ? null : 'page', { status });
  };
  return { sent, web: { fetch } as never };
};

test('a website with the check gets the form, and is told nothing', async () => {
  const { sent, web } = website(200);
  assert.equal(await isCheckThere('vi', never, web), true);
  assert.equal(
    sent[0]?.address,
    'https://tuturuuu.com/native-integrity/desktop-check?lang=vi'
  );
  assert.equal(sent[0]?.init.credentials, 'omit');
});

test('any other answer leads to the sign-in of the website', async () => {
  for (const status of [204, 404, 503]) {
    const { web } = website(status);
    assert.equal(await isCheckThere('en', never, web), false, `${status}`);
  }
});

test('a redirect is not followed, and leads there too', async () => {
  for (const status of [301, 302, 307, 308]) {
    const { sent, web } = website(status);
    assert.equal(await isCheckThere('en', never, web), false, `${status}`);
    assert.equal(sent[0]?.init.redirect, 'error');
  }
});

test('so does a website that can not be reached', async () => {
  assert.equal(await isCheckThere('en', never, website('gone').web), false);
});

test('so does one that does not answer in time', async () => {
  const waits = setTimeout(() => {}, 10_000);
  const before = Date.now();
  assert.equal(await isCheckThere('en', never, website('silent').web), false);
  clearTimeout(waits);
  assert.ok(Date.now() - before < 5000);
});

test('closing the window in between ends the question with a no', async () => {
  const stop = new AbortController();
  const answer = isCheckThere('en', stop.signal, website('silent').web);
  stop.abort();
  assert.equal(await answer, false);
});
