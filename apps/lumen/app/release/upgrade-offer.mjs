// Signs the offer that switches on the upgrade in installed Mac apps, or takes it back. It uploads nothing.
// Everything about the app comes from the finished zip itself. Without --sign it only shows the text and does not open the key.
//
//   node release/upgrade-offer.mjs Tuturuuu.zip --number 1 --until 2027-01-08 --first
//   node release/upgrade-offer.mjs Tuturuuu.zip --number 1 --until 2027-01-08 --first --sign SHA256_OF_THE_TEXT --key path/to/key --write upgrade.json
//
// After the first one, name the file that is out now with --after upgrade.json in place of --first.
// Take it back with the next number and --take-back in place of the zip.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { PREFIX, readOffer } = require('../desktop/offer.cjs');
const { over } = require('../desktop/notice.cjs');
const LONGEST = 30 * 24 * 60 * 60 * 1000;
/** Tuturuuu's own build writes here which data formats of Lumen it can take over: `{"formats":[lowest,highest]}`. */
const TAKES = 'Contents/Resources/lumen-takeover.json';

const system = (file, args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 });
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
async function sumOf(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** What the zip holds, once macOS says that it is the app Lumen will accept. */
export async function readApp(zip, to, run = system) {
  if (!['address', 'name', 'app', 'signer'].every((fact) => to[fact]?.trim())) throw new Error('desktop/upgrade-to.json is not filled in, so Lumen would not use an offer');
  const folder = mkdtempSync(join(tmpdir(), 'upgrade-offer-'));
  try {
    const { size } = statSync(zip);
    const sum = await sumOf(zip);
    run('/usr/bin/tar', ['-x', '-p', '-f', realpathSync(zip), '-C', folder]);
    if (readdirSync(folder).join('/') !== to.name) throw new Error(`The zip must hold exactly ${to.name}`);
    const app = join(folder, to.name);
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', `=identifier "${to.app}" and (${to.signer})`, app]);
    run('/usr/sbin/spctl', ['--assess', '--type', 'execute', app]);
    const says = (name) => run('/usr/bin/plutil', ['-extract', name, 'raw', '-o', '-', join(app, 'Contents/Info.plist')]).trim();
    if (says('CFBundleIdentifier') !== to.app) throw new Error('The zip holds another app');
    let formats;
    try { ({ formats } = JSON.parse(readFileSync(join(app, TAKES), 'utf8'))); } catch { throw new Error(`The app does not say which data it takes over (${TAKES})`); }
    const found = { version: says('CFBundleShortVersionString'), size, sha256: sum, macos: says('LSMinimumSystemVersion'), formats };
    if (statSync(zip).size !== size || await sumOf(zip) !== sum) throw new Error('The zip changed meanwhile');
    return found;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The text to sign. `app` is nothing to take the offer back, `before` is the file that is out now. */
export function planOffer(app, { number, until, before }, trusted, now = Date.now()) {
  if (!/^[1-9]\d{0,8}$/u.test(number ?? '')) throw new Error('Pass --number as a whole number from 1');
  const end = /^\d{4}-\d\d-\d\d$/u.test(until ?? '') ? Date.parse(`${until}T00:00:00Z`) : NaN;
  if (Number.isNaN(end) || new Date(end).toISOString().slice(0, 10) !== until) throw new Error('Pass --until as YYYY-MM-DD');
  if (over(until, now) || end > now + LONGEST) throw new Error('--until must lie within the next 30 days');
  if (before !== undefined) {
    const old = readOffer(before, trusted);
    if (!old) throw new Error('The offer that is out is not valid. Take a fresh file');
    if (Number(number) <= old.number) throw new Error(`Number ${old.number} is already out. Pass a higher one`);
  }
  return JSON.stringify({ number: Number(number), until, systems: app ? { 'mac-arm64': app } : {} });
}

/** The signed offer, read back the way the app reads it. `agreed` is the sum of the text that somebody has read. */
export function signOffer(text, agreed, readKey, trusted) {
  if (agreed !== sha256(text)) throw new Error('--sign is not the SHA-256 of this text. Nothing was signed');
  let key;
  // Only this sentence, so nothing of the file can reach the screen.
  try { key = createPrivateKey(readKey()); } catch { throw new Error('The key file cannot be read'); }
  if (createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64') !== trusted) throw new Error('This is not the release key');
  const offer = { text, signature: sign(null, Buffer.from(PREFIX + text), key).toString('base64') };
  if (!readOffer(offer, trusted)) throw new Error('The app would not accept this offer');
  return offer;
}

// The real path, because Node names this file by it when the script is started through a link such as /tmp on a Mac.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const text = Object.fromEntries(['number', 'until', 'after', 'sign', 'key', 'write'].map((name) => [name, { type: 'string' }]));
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { ...text, first: { type: 'boolean' }, 'take-back': { type: 'boolean' } } });
  if (positionals.length !== (values['take-back'] ? 0 : 1)) throw new Error('Pass one zip, or --take-back');
  if (Boolean(values.first) === (values.after !== undefined)) throw new Error('Pass --after with the file that is out now, or --first if none ever was');
  const signing = ['sign', 'key', 'write'].filter((name) => values[name] !== undefined);
  if (signing.length % 3) throw new Error('To sign, pass --sign, --key and --write together');
  const trusted = require('../desktop/release-key.json').ed25519;
  const before = values.after === undefined ? undefined : JSON.parse(readFileSync(values.after, 'utf8'));
  const app = values['take-back'] ? undefined : await readApp(positionals[0], require('../desktop/upgrade-to.json'));
  const plan = planOffer(app, { ...values, before }, trusted);
  console.log(`Text:    ${plan}\nSHA-256: ${sha256(plan)}`);
  if (!signing.length) console.log('Nothing was signed. Read the text, then pass its SHA-256 with --sign, and --key and --write');
  else {
    const offer = signOffer(plan, values.sign, () => readFileSync(values.key, 'utf8'), trusted);
    writeFileSync(values.write, `${JSON.stringify(offer)}\n`, { flag: 'wx' });
    console.log(`Signed and wrote ${values.write}. Nothing is uploaded`);
  }
}
