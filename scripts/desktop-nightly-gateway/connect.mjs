// What a job needs to talk to a gateway: a fresh token of GitHub for every
// request, the stop switch as main has it now, and files sent in parts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { open, stat, writeFile } from 'node:fs/promises';

const API = 'https://api.github.com/repos/tutur3u/platform/contents/';
const TRIES = 3;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Only our own Workers get a token. The name of the Worker is also the audience,
 * so a token for the test Worker opens nothing else.
 */
export function audienceOf(name, origin) {
  const [, worker, test = ''] =
    /^https:\/\/([a-z-]+?)(-test)?\.[a-z0-9-]{1,63}\.workers\.dev$/u.exec(
      origin ?? ''
    ) ?? [];
  assert.equal(worker, name, 'This is not the address of the gateway');
  return worker + test;
}

export function tokensFrom(env, audience, send = fetch) {
  const address = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  address.searchParams.set('audience', audience);
  return async () => {
    const response = await send(address, {
      headers: {
        authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error('GitHub gave no token');
    return (await response.json()).value;
  };
}

/** Reads a JSON file of main as it is now. Nobody guesses what an unread one says. */
export async function readMain(path, { GITHUB_TOKEN }, send = fetch) {
  const response = await send(`${API}${path}?ref=main`, {
    headers: {
      accept: 'application/vnd.github.raw+json',
      authorization: `Bearer ${GITHUB_TOKEN}`,
    },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  assert.ok(response.ok, `Unreadable on main: ${path}`);
  return response.json();
}

/** What can't be read means stop. */
export const switchFrom =
  (path, env, send = fetch) =>
  async () =>
    assert.deepEqual(
      await readMain(path, env, send),
      { stop: false },
      'Publishing is stopped'
    );

/**
 * Asks again only if the answer got lost or the gateway was not ready. What the
 * gateway refuses stays refused. `again` is asked before every new try and may end
 * it. Errors name the step, never an address.
 */
export const connect =
  ({ origin, token, send = fetch, wait = 2000 }) =>
  async (step, method, path, { headers, body, again } = {}) => {
    for (let attempt = 1; ; attempt++) {
      if (attempt > 1) await again?.();
      let response;
      try {
        response = await send(origin + path, {
          method,
          headers: { ...headers, authorization: `Bearer ${await token()}` },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(300_000),
        });
      } catch {
        // Without an answer nobody knows whether it was done.
      }
      if (response?.ok) return response.json();
      const isFinal = response && response.status !== 503;
      if (isFinal || attempt === TRIES) {
        const { refused } = (await response?.json().catch(() => null)) ?? {};
        throw new Error(`${step}: ${refused ?? 'no answer'}`);
      }
      await new Promise((resolve) => setTimeout(resolve, wait * attempt));
    }
  };

export const json = (value) => ({
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(value),
});

/** Every step about a file says for which offer it is, so a no comes before it. */
export const callFor =
  (call, { signing_run, hotfix, clock }) =>
  (step, method, path, { headers, body } = {}) =>
    call(step, method, path, {
      headers: {
        ...headers,
        'x-signing-run': signing_run,
        'x-clock': String(clock),
        ...(hotfix && { 'x-hotfix': hotfix }),
      },
      body,
    });

/** Sends the parts and returns what joins them. */
export async function sendParts(call, place, begun, size, read) {
  const parts = [];
  for (let from = 0; from < size; from += begun.part) {
    const bytes = await read(from, Math.min(begun.part, size - from));
    const number = parts.length + 1;
    parts.push(
      await call(`part ${number}`, 'PUT', `${place}/${number}`, {
        headers: {
          'content-type': 'application/octet-stream',
          'x-upload': begun.upload,
          'x-part-sha256': sha256(bytes),
        },
        body: bytes,
      })
    );
  }
  return { upload: begun.upload, parts };
}

export async function describe(path) {
  const whole = createHash('sha256');
  const file = await open(path);
  try {
    for await (const chunk of file.createReadStream({ autoClose: false }))
      whole.update(chunk);
  } finally {
    await file.close();
  }
  return { size: (await stat(path)).size, sha256: whole.digest('hex') };
}

/** Uploads one file to `place`, or finds that exactly this one is there. */
export async function upload(call, place, path) {
  const wanted = await describe(path);
  const begun = await call('start', 'POST', place, json(wanted));
  if (begun.there) return 'unchanged';
  const source = await open(path);
  let end;
  try {
    end = await sendParts(
      call,
      place,
      begun,
      wanted.size,
      async (from, length) => {
        const bytes = Buffer.alloc(length);
        const { bytesRead } = await source.read(bytes, 0, length, from);
        assert.equal(bytesRead, length, 'The file has changed');
        return bytes;
      }
    );
  } finally {
    await source.close();
  }
  await call('complete', 'POST', `${place}/complete`, json(end));
  return 'uploaded';
}

/** Reads a public file as people get it, and compares size and checksum. */
export async function readBack(address, { size, sha256: sum }, send = fetch) {
  const response = await send(address, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(300_000),
  });
  assert.equal(response.status, 200, 'A published file is not there');
  const whole = createHash('sha256');
  let length = 0;
  for await (const chunk of response.body) {
    whole.update(chunk);
    length += chunk.length;
  }
  assert.equal(length, size, 'A published file has another size');
  assert.equal(whole.digest('hex'), sum, 'Another file is published');
}

/** Reads a public list as people get it, past every cache. */
export async function readList(address, send = fetch) {
  const response = await send(address, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  assert.equal(response.status, 200, 'A published list is not there');
  return response.json();
}

/**
 * Saves the state outside the bucket, for the day it is lost. It must not make a
 * withdrawal look as if it had failed, so an error is only said.
 */
export async function keepCopy(call, { COPY }) {
  if (!COPY) return;
  try {
    const { copy } = await call('copy', 'GET', '/copy');
    await writeFile(COPY, `${JSON.stringify(copy)}\n`);
  } catch (error) {
    console.error(`no copy of the state: ${error.message}`);
  }
}
