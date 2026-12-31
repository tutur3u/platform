import { createHash, createHmac } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { describe } from './files.mjs';

export const BUCKET = 'tuturuuu-lumen-packs';
export const LIMIT = 100_000_000;
const LATEST = 'catalogue/latest.json';

export const sha256 = (value) =>
  createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();

/** Signs one S3 request (AWS Signature Version 4). Every header is signed. */
export function sign({ method, url, headers, body, date, region, key }) {
  const { host, pathname, search } = new URL(url);
  if (search) throw new Error('Queries are not signed');
  const time = `${date.toISOString().slice(0, 19).replace(/[-:]/gu, '')}Z`;
  const all = {
    ...headers,
    host,
    'x-amz-content-sha256': sha256(body ?? ''),
    'x-amz-date': time,
  };
  const names = Object.keys(all).sort();
  const signed = names.join(';');
  const canonical = [
    method,
    pathname,
    '',
    ...names.map((name) => `${name}:${all[name]}`),
    '',
    signed,
    all['x-amz-content-sha256'],
  ].join('\n');
  const scope = `${time.slice(0, 8)}/${region}/s3/aws4_request`;
  const secret = scope
    .split('/')
    .reduce((parent, part) => hmac(parent, part), `AWS4${key.secret}`);
  const signature = hmac(
    secret,
    `AWS4-HMAC-SHA256\n${time}\n${scope}\n${sha256(canonical)}`
  ).toString('hex');
  delete all.host;
  return {
    ...all,
    authorization: `AWS4-HMAC-SHA256 Credential=${key.id}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
  };
}

/** Talks to one bucket. Errors name the step and status, never a credential. */
export function bucket({
  account,
  token,
  name: bucketName = BUCKET,
  send = fetch,
}) {
  if (!/^[0-9a-f]{32}$/u.test(account)) throw new Error('Pass the account ID');
  if (!/^[0-9a-f]{32}$/u.test(token?.id) || !token.value)
    throw new Error('Pass the token as {"id", "value"} on standard input');
  // Cloudflare derives the S3 secret from the token value this way.
  const key = { id: token.id, secret: sha256(token.value) };
  return async (method, name, headers = {}, body) => {
    const url = `https://${account}.r2.cloudflarestorage.com/${bucketName}/${name}`;
    return send(url, {
      method,
      headers: sign({
        method,
        url,
        // A compressed answer carries a weak ETag (`W/"…"`), which matches
        // neither the saved ETag nor an If-Match condition.
        headers: { 'accept-encoding': 'identity', ...headers },
        body,
        date: new Date(),
        region: 'auto',
        key,
      }),
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(900_000),
    });
  };
}

function checkContent(path, bytes) {
  const file = describe(path);
  if (!file) throw new Error(`${path} is not a path that may be published`);
  if (bytes.length === 0 || bytes.length > LIMIT)
    throw new Error(`${path} is empty or larger than 100 MB`);
  if (file.sha256 && file.sha256 !== sha256(bytes))
    throw new Error(`${path} does not have the SHA-256 in its name`);
  const starts = (offset, value) =>
    bytes.subarray(offset, offset + value.length).equals(Buffer.from(value));
  if (path.endsWith('.zip') && !starts(0, 'PK\x03\x04'))
    throw new Error(`${path} is not a zip file`);
  if (path.endsWith('.webp') && !(starts(0, 'RIFF') && starts(8, 'WEBP')))
    throw new Error(`${path} is not a WebP picture`);
  if (path.endsWith('.json')) JSON.parse(bytes.toString('utf8'));
  return { ...file, path, bytes };
}

/** The catalogue number that latest.json names: `{"number": 7}`. */
function latestNumber(bytes) {
  const value = JSON.parse(bytes.toString('utf8'));
  if (
    Object.keys(value ?? {}).join() !== 'number' ||
    !describe(`catalogue/${value.number}.json`) ||
    !Number.isInteger(value.number)
  )
    throw new Error(`${LATEST} must be exactly {"number": N}`);
  return value.number;
}

async function files(directory, root = directory) {
  const found = [];
  for (const name of (await readdir(directory)).sort()) {
    const path = join(directory, name);
    const info = await lstat(path);
    if (info.isDirectory()) found.push(...(await files(path, root)));
    else if (info.isFile())
      found.push(relative(root, path).split(sep).join('/'));
    else throw new Error(`${name} is not a regular file`);
  }
  return found;
}

/**
 * Reads the files to publish. `approved` is the checked list, one
 * `<sha256>  <path>` per line, and must name exactly the files in the folder.
 */
export async function plan(directory, approved) {
  const list = new Map();
  for (const line of approved.split('\n').filter(Boolean)) {
    const match = /^([0-9a-f]{64}) {2}(\S+)$/u.exec(line);
    if (!match || list.has(match[2]))
      throw new Error('The approved list has a wrong or repeated line');
    list.set(match[2], match[1]);
  }
  const paths = await files(directory);
  if (paths.length === 0) throw new Error('There is nothing to publish');
  for (const path of list.keys())
    if (!paths.includes(path)) throw new Error(`${path} is missing`);
  const items = [];
  for (const path of paths) {
    const bytes = await readFile(join(directory, path));
    if (list.get(path) !== sha256(bytes))
      throw new Error(`${path} is not the approved file`);
    items.push(checkContent(path, bytes));
  }
  // Packs first, then catalogues, and the pointer to them last.
  const rank = ({ path }) =>
    path === LATEST ? 2 : path.startsWith('catalogue/') ? 1 : 0;
  return items.sort((a, b) => rank(a) - rank(b));
}

/** Reads one stored file, or returns null when there is none. */
export async function read(call, key) {
  const response = await call('GET', key);
  if (response.status === 404) return null;
  if (response.status !== 200)
    throw new Error(`Reading ${key} failed with ${response.status}`);
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    etag: response.headers.get('etag'),
  };
}

/** Uploads one file when the condition holds, and reads it back. */
export async function store(call, item, condition) {
  const { status } = await call(
    'PUT',
    item.key,
    { 'content-type': item.type, ...condition },
    item.bytes
  );
  if (status !== 200)
    throw new Error(`Uploading ${item.path} failed with ${status}`);
  const stored = await read(call, item.key);
  if (!stored?.bytes.equals(item.bytes))
    throw new Error(`${item.path} was not stored as sent`);
}

/** Stores a file that never changes. Returns false when it is there already. */
export async function storeFixed(call, item) {
  const stored = await read(call, item.key);
  if (stored && !stored.bytes.equals(item.bytes))
    throw new Error(`${item.path} is already published with other bytes`);
  if (!stored) await store(call, item, { 'if-none-match': '*' });
  return !stored;
}

async function publishLatest(call, item) {
  const number = latestNumber(item.bytes);
  for (const name of [`${number}.json`, `${number}.json.sig`])
    if (!(await read(call, describe(`catalogue/${name}`).key)))
      throw new Error(`catalogue/${name} must be published first`);
  const live = await read(call, item.key);
  if (live?.bytes.equals(item.bytes)) return null;
  if (live && latestNumber(live.bytes) > number)
    throw new Error(`${LATEST} already names a newer catalogue`);
  return live ? { 'if-match': live.etag } : { 'if-none-match': '*' };
}

/** Uploads the planned files and reads each one back. */
export async function publish(items, call) {
  const done = [];
  for (const item of items) {
    let written;
    if (item.path === LATEST) {
      const condition = await publishLatest(call, item);
      if (condition) await store(call, item, condition);
      written = condition !== null;
    } else written = await storeFixed(call, item);
    done.push(`${written ? 'uploaded' : 'unchanged'} ${item.path}`);
  }
  return done;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [directory, approved, write] = process.argv.slice(2);
  if (!directory || !approved || (write && write !== '--write'))
    throw new Error('Usage: upload.mjs <folder> <approved list> [--write]');
  const items = await plan(directory, await readFile(approved, 'utf8'));
  if (write) {
    const call = bucket({
      account: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
      token: JSON.parse(await text(process.stdin)),
    });
    for (const line of await publish(items, call)) console.log(line);
  } else
    for (const { path, bytes } of items)
      console.log(`would upload ${path} (${bytes.length} bytes)`);
}
