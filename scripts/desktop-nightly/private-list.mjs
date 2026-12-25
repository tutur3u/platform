// Usage: private-list.mjs FOLDER PORT. Stands in for the public address of the
// updates on this Mac alone, so that a signed app can update itself before the
// list is public. It answers only the list and the zip that FOLDER/offer.json
// names, anything else with 404, and writes each question into FOLDER/asked.
// The keys are made here and stay in the memory of this process. Nothing on the
// Mac is changed: whoever starts this says whether it trusts FOLDER/root.pem.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  createReadStream,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:https';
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
    response.on('finish', () => note({ kind: 'sent', path }));
    createReadStream(file).pipe(response);
  });
  server.on('tlsClientError', ({ code }) =>
    note({ kind: 'refused', code: String(code) })
  );
  // macOS lets everybody open this port only for all addresses at once.
  server.on('connection', (socket) => {
    if (!/^(?:::1|(?:::ffff:)?127\.0\.0\.1)$/u.test(socket.remoteAddress ?? ''))
      socket.destroy();
  });
  server.listen(port, '::', () =>
    writeFileSync(join(folder, 'ready'), String(server.address().port))
  );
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
