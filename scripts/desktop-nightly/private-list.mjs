// Usage: private-list.mjs FOLDER PORT. Stands in for the public address of the
// updates on this Mac alone, so that a signed app can update itself before the
// list is public. It answers only the list and the zip that FOLDER/offer.json
// names, anything else with 404, and writes each question into FOLDER/asked,
// with the sum of every file that it sent. It also answers which address the
// name has, at the port in FOLDER/names: this Mac, and nothing about HTTPS.
// The keys are made here and stay in the memory of this process. Nothing on the
// Mac is changed: whoever starts this says whether it trusts FOLDER/root.pem.
import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  createReadStream,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { getServers } from 'node:dns';
import { createServer } from 'node:https';
import { isIPv6 } from 'node:net';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import { pathToFileURL } from 'node:url';
import { FEED_URL, UPDATE } from './release-files.mjs';

export const HOST = new URL(FEED_URL).hostname;
const LIST = new URL(FEED_URL).pathname;
const zipPath = (version) =>
  new URL(`../${version}/${UPDATE}`, FEED_URL).pathname;

const configOf = (name) => `[req]
distinguished_name = name
prompt = no
[name]
CN = ${name}
[root]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign
subjectKeyIdentifier = hash
[site]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:${HOST}
`;

/** A certificate for this one name, and the root that a Mac may trust. */
function certify(folder, name) {
  const at = (ending) => join(folder, `${name}.${ending}`);
  const openssl = (key, ...args) =>
    execFileSync('/usr/bin/openssl', args, { encoding: 'utf8', input: key });
  const newKey = () =>
    generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    }).privateKey;
  const [rootConfig, config] = [at('conf'), at('site.conf')];
  writeFileSync(rootConfig, configOf(`Made up for one run (${name})`));
  writeFileSync(config, configOf(HOST));
  const [rootKey, key] = [newKey(), newKey()];
  const ask = ['req', '-new', '-key', '/dev/stdin', '-config'];
  const days = ['-days', '2', '-sha256'];
  const self = ['-x509', '-extensions', 'root'];
  const root = openssl(rootKey, ...ask, rootConfig, ...self, ...days);
  writeFileSync(at('pem'), root);
  writeFileSync(at('csr'), openssl(key, ...ask, config));
  const serial = `0x${randomBytes(8).toString('hex')}`;
  const by = ['-CA', at('pem'), '-CAkey', '/dev/stdin', '-set_serial', serial];
  const site = ['-extfile', config, '-extensions', 'site'];
  const asked = ['x509', '-req', '-in', at('csr')];
  const cert = openssl(rootKey, ...asked, ...by, ...site, ...days);
  writeFileSync(at('site.pem'), cert);
  return createSecureContext({ key, cert });
}

/**
 * What the app is offered from now on. With `stranger`, the first answer still
 * comes with the usual certificate, and everything after it with one that no
 * Mac trusts: the app reads the list itself before macOS's updater does.
 */
export function offer(folder, { id, version, list, zip, stranger = false }) {
  const next = join(folder, 'offer.next');
  writeFileSync(next, JSON.stringify({ id, version, list, zip, stranger }));
  renameSync(next, join(folder, 'offer.json'));
}
/** The signed list, with nothing changed but these fields of its update. */
export function changedList(text, fields) {
  const list = JSON.parse(text);
  Object.assign(list.releases[0].updateTo, fields);
  return `${JSON.stringify(list, null, 2)}\n`;
}
/** Everything that was asked for during this offer. */
export function asked(folder, id) {
  const file = join(folder, 'asked');
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  return lines.map((line) => JSON.parse(line)).filter((it) => it.id === id);
}

/**
 * The public name has a record of the type HTTPS (65), and that one names the
 * public addresses too. /etc/hosts replaces A and AAAA alone. This answers for
 * the name, and for those that say whether macOS asks here: this Mac for A and
 * AAAA, and that there is nothing else. Without a reply, it is another name.
 */
export function nameAnswer(query) {
  const labels = [];
  let at = 12;
  while (query[at]) {
    labels.push(query.toString('latin1', at + 1, at + 1 + query[at]));
    at += query[at] + 1;
  }
  const type = query.readUInt16BE(at + 1);
  const name = labels.join('.').toLowerCase();
  if (name.replace(/^ready-\d+\./u, '') !== HOST) return { type, reply: null };
  const data = { 1: [127, 0, 0, 1], 28: [...Array(15).fill(0), 1] }[type];
  const head = Buffer.alloc(12);
  query.copy(head, 0, 0, 2);
  head.writeUInt16BE(0x8580, 2);
  head.writeUInt16BE(1, 4);
  head.writeUInt16BE(data ? 1 : 0, 6);
  // The name of the question, the type, the class, five seconds, the address.
  const answer = data
    ? [0xc0, 12, 0, type, 0, 1, 0, 0, 0, 5, 0, data.length, ...data]
    : [];
  const reply = Buffer.concat([
    head,
    query.subarray(12, at + 5),
    Buffer.from(answer),
  ]);
  return { type, reply };
}

/** The addresses in a record of the type HTTPS, as dig writes it. */
export function hintsOf(text) {
  const hex = /\\# \d+ ([0-9A-F\s]+)/iu.exec(text)?.[1].replace(/\s/gu, '');
  if (!hex)
    return [...text.matchAll(/ipv[46]hint="?([^\s"]+)/gu)].flatMap(([, all]) =>
      all.split(',')
    );
  const data = Buffer.from(hex, 'hex');
  const found = [];
  let at = 2;
  while (data[at]) at += data[at] + 1;
  at += 1;
  while (at + 4 <= data.length) {
    const [key, size] = [data.readUInt16BE(at), data.readUInt16BE(at + 2)];
    const value = data.subarray(at + 4, at + 4 + size);
    const length = { 4: 4, 6: 16 }[key];
    for (let i = 0; length && i + length <= size; i += length) {
      const one = value.subarray(i, i + length);
      found.push(
        length === 4
          ? [...one].join('.')
          : one.toString('hex').match(/.{4}/gu).join(':')
      );
    }
    at += 4 + size;
  }
  return found;
}

/** Other names go where this Mac asked before. */
function passOn(query, answer) {
  const usual = getServers().find((it) => !it.includes(']'));
  if (!usual) return;
  const socket = createSocket(isIPv6(usual) ? 'udp6' : 'udp4');
  const end = setTimeout(() => socket.close(), 5000);
  socket.on('error', () => {});
  socket.once('message', (reply) => {
    clearTimeout(end);
    socket.close();
    answer(reply);
  });
  socket.send(query, 53, usual);
}

function serve(folder, port) {
  const [own, stranger] = ['root', 'stranger'].map((it) => certify(folder, it));
  const now = () =>
    JSON.parse(readFileSync(join(folder, 'offer.json'), 'utf8'));
  const note = (what) =>
    appendFileSync(
      join(folder, 'asked'),
      `${JSON.stringify({ id: now().id, ...what })}\n`
    );
  /** The offer whose list was answered, once strangers are meant to follow. */
  let turned = null;
  const contextNow = () =>
    now().stranger && turned === now().id ? stranger : own;

  const server = createServer({
    SNICallback: (_, done) => done(null, contextNow()),
  });
  server.on('request', (request, response) => {
    const pathname = (request.url ?? '').split(/[?#]/u)[0];
    const path = /^[\w./-]{1,120}$/u.test(pathname) ? pathname : 'another path';
    const { id, version, list, zip, stranger: isTurning } = now();
    const isOurs = request.method === 'GET' && request.headers.host === HOST;
    const file = { [LIST]: list, [zipPath(version)]: zip }[pathname];
    const isWhole = request.headers.range === undefined;
    const status = isOurs && file ? 200 : 404;
    note({ kind: 'asked', path, status, isWhole });
    if (status !== 200) return response.writeHead(404).end();
    if (isTurning && file === list) turned = id;
    // As the public address says it.
    const [type, cache] =
      file === list
        ? ['application/json', 'public, max-age=300, no-transform']
        : [
            'application/zip',
            'public, max-age=31536000, immutable, no-transform',
          ];
    response.writeHead(200, {
      'cache-control': cache,
      'content-length': statSync(file).size,
      'content-type': type,
      ...(isTurning && { connection: 'close' }),
    });
    const hash = createHash('sha256');
    let bytes = 0;
    const content = createReadStream(file);
    content.on('data', (chunk) => {
      hash.update(chunk);
      bytes += chunk.length;
    });
    response.on('finish', () =>
      note({ kind: 'sent', path, bytes, sum: hash.digest('hex'), isWhole })
    );
    content.pipe(response);
  });
  server.on('tlsClientError', ({ code }) =>
    note({ kind: 'refused', code: String(code) })
  );
  // macOS lets everybody open this port only for all addresses at once.
  server.on('connection', (socket) => {
    if (!/^(?:::1|(?:::ffff:)?127\.0\.0\.1)$/u.test(socket.remoteAddress ?? ''))
      socket.destroy();
  });
  const names = createSocket('udp4');
  names.on('message', (query, { address, port: from }) => {
    try {
      const { type, reply } = nameAnswer(query);
      const answer = (it) => names.send(it, from, address);
      if (!reply) return passOn(query, answer);
      note({ kind: 'name', type });
      answer(reply);
    } catch {
      // This was no question for a name.
    }
  });
  names.bind(0, '127.0.0.1', () => {
    writeFileSync(join(folder, 'names'), String(names.address().port));
    server.listen(port, '::', () =>
      writeFileSync(join(folder, 'ready'), String(server.address().port))
    );
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [folder, port] = process.argv.slice(2);
  if (!folder || !/^\d+$/u.test(port ?? ''))
    throw new Error('A folder and a port are needed');
  process.umask(0o077);
  serve(folder, Number(port));
}
