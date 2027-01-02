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
const asks = (answer: () => Promise<Response>) => {
  const sent: { address: unknown; init?: RequestInit }[] = [];
  const fetch = (address: unknown, init?: RequestInit) => {
    sent.push({ address, init });
    return answer();
  };
  return { sent, web: { fetch } as never };
};

test('a website with the check gets the form, and is told nothing', async () => {
  const { sent, web } = asks(async () => new Response('page'));
  assert.equal(await isCheckThere('vi', never, web), true);
  assert.equal(
    sent[0]?.address,
    'https://tuturuuu.com/native-integrity/desktop-check?lang=vi'
  );
  assert.equal(sent[0]?.init?.credentials, 'omit');
});

test('a website without it, or that leads elsewhere, gets its own sign-in', async () => {
  for (const status of [404, 302, 503]) {
    const { web } = asks(async () => new Response(null, { status }));
    assert.equal(await isCheckThere('en', never, web), false);
  }
});

test('without a connection the form comes, and says so itself', async () => {
  const { web } = asks(async () => {
    throw new Error('no connection');
  });
  assert.equal(await isCheckThere('en', never, web), true);
});
