// What a gateway does with a request, whichever channel it publishes. Each
// gateway is deployed with a copy of its own, so changing one changes no other.

/** Says no with a status and one fixed word, which may be logged and shown. */
export class Refusal extends Error {
  constructor(status, reason) {
    super(reason);
    this.status = status;
  }
}
export const need = (fine, status, reason) => {
  if (!fine) throw new Refusal(status, reason);
};

export const SHA = /^[a-f0-9]{40}$/u;
export const DIGEST = /^[a-f0-9]{64}$/u;
export const MACOS = /^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/u;
export const MAX_APP = 300_000_000;
const MAX_TEXT = 64_000;

export const isTime = (value) =>
  typeof value === 'string' &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

/** The size and the checksum of a file, and nothing else. */
export const isFile = (file) =>
  Object.keys(file ?? {})
    .sort()
    .join() === 'sha256,size' &&
  DIGEST.test(file.sha256) &&
  Number.isSafeInteger(file.size) &&
  file.size > 0 &&
  file.size <= MAX_APP;

export const hex = (buffer) =>
  Array.from(new Uint8Array(buffer), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

/** What `ask` and `offer` have in their body, for the steps that carry a file. */
export function wantedIn({ headers }) {
  const clock = { true: true, false: false }[headers.get('X-Clock')];
  const hotfix = headers.get('X-Hotfix') ?? undefined;
  return { signing_run: headers.get('X-Signing-Run') ?? '', hotfix, clock };
}

export const digestOfText = async (text) =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export async function readBody(request, limit) {
  const length = Number(request.headers.get('Content-Length'));
  need(
    request.body && Number.isSafeInteger(length) && length > 0,
    400,
    'length'
  );
  need(length <= limit, 413, 'length');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for await (const chunk of request.body) {
    need(offset + chunk.length <= length, 400, 'length');
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  need(offset === length, 400, 'length');
  return bytes;
}

/** An object with known parts alone, so that nobody slips in a name or a key. */
export async function readJson(request, keys) {
  let value;
  try {
    value = JSON.parse(
      new TextDecoder().decode(await readBody(request, MAX_TEXT))
    );
  } catch (error) {
    if (error instanceof Refusal) throw error;
  }
  need(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => keys.includes(key)),
    400,
    'body'
  );
  return value;
}

/** Reads a stored file as a stream, which the Worker never holds as a whole. */
export async function digestStream(stream) {
  const sink = new crypto.DigestStream('SHA-256');
  await stream.pipeTo(sink);
  return hex(await sink.digest);
}

/**
 * Reads a JSON file of main, which is public. GitHub may answer with a text that is
 * five minutes old, so the job that publishes also asks the API of GitHub, which
 * needs a token.
 */
export const readPublic = async (address, request) =>
  JSON.parse(await readText(address, request));
export async function readText(address, request = fetch) {
  const response = await request(address, {
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  if (response.status !== 200) throw new Error('A public file is unreadable');
  return response.text();
}
export const MAIN = 'https://raw.githubusercontent.com/tutur3u/platform/main/';
export const stopSwitch =
  (path, request = fetch) =>
  async () =>
    JSON.stringify(await readPublic(MAIN + path, request)) !== '{"stop":false}';

const ifNew = () => new Headers({ 'If-None-Match': '*' });

/**
 * Writes a text that never changes again. It looks first, because a locked
 * bucket may answer a write to an existing name with an error.
 */
export async function keepOnce(bucket, key, text, reason) {
  const there = await bucket.get(key);
  if (!there) {
    const made = await bucket
      .put(key, text, {
        onlyIf: ifNew(),
        httpMetadata: { contentType: 'application/json' },
      })
      .catch(() => null);
    if (made) return true;
  }
  const kept = there ?? (await bucket.get(key));
  if (!kept) throw new Error('The record was not written');
  need((await kept.text()) === text, 409, reason);
  return false;
}

/** Finds the one route of a request. Anything else is none. */
export function routeIn(routes, request, isVersion) {
  const url = new URL(request.url);
  if (url.protocol !== 'https:' || url.search) return null;
  for (const [method, path, action, operation] of routes) {
    const match = request.method === method && path.exec(url.pathname);
    if (!match) continue;
    const { version, kind, number } = match.groups ?? {};
    if (version && !isVersion(version)) return null;
    return { action, operation, version, kind, number: Number(number) };
  }
  return null;
}

/** Answers with JSON and logs one line without a token, a key or an address. */
export const answerWith =
  ({ event, routes, isVersion, run, log }) =>
  async (request) => {
    const route = routeIn(routes, request, isVersion);
    let status = 200;
    let result;
    let failed;
    try {
      need(route, 403, 'route');
      result = await run(request, route);
    } catch (error) {
      // The text of another error could hold an address or a key of a file.
      const refused = error instanceof Refusal;
      status = refused ? error.status : 503;
      result = { refused: refused ? error.message : 'unavailable' };
      if (!refused) failed = /^\w{1,40}$/u.exec(error?.name)?.[0];
    }
    log(
      JSON.stringify({
        event,
        run: route?.run,
        operation: route?.operation,
        version: route?.version,
        status,
        refused: result.refused,
        failed,
      })
    );
    return Response.json(result, {
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
  };
