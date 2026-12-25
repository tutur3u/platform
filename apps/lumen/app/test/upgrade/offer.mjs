// Makes and signs an offer with a TEST key, for trials of the upgrade. It never signs with the release key and uploads nothing.
//
//   node test/upgrade/offer.mjs Tuturuuu.zip --version 1.0.0 --macos 12.0 --formats 20,24 --number 1 --until 2027-01-24 --key test-key.pem --write upgrade.json
import { createHash, createPublicKey, sign } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { PREFIX, readOffer } = require('../../desktop/offer.cjs');
const release = require('../../desktop/release-key.json').ed25519;

/** The signed file for this zip, read back the way the app reads it. */
export function makeOffer(zip, { version, macos, formats, number, until }, pem) {
  const key = createPublicKey(pem).export({ type: 'spki', format: 'der' }).toString('base64');
  if (key === release) throw new Error('This is the release key. This script is for test keys only');
  const app = { version, size: zip.length, sha256: createHash('sha256').update(zip).digest('hex'), macos, formats };
  const text = JSON.stringify({ number, until, systems: { 'mac-arm64': app } });
  const offer = { text, signature: sign(null, Buffer.from(PREFIX + text), pem).toString('base64') };
  if (!readOffer(offer, key)) throw new Error('The app would not accept this offer');
  return { offer, key };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['version', 'macos', 'formats', 'number', 'until', 'key', 'write'].map((name) => [name, { type: 'string' }])) });
  if (positionals.length !== 1 || !values.key || !values.write) throw new Error('Pass one zip, --key and --write');
  const { offer, key } = makeOffer(readFileSync(positionals[0]), { ...values, number: Number(values.number), formats: (values.formats ?? '').split(',').map(Number) }, readFileSync(values.key, 'utf8'));
  writeFileSync(values.write, `${JSON.stringify(offer)}\n`, { flag: 'wx' });
  console.log(`Wrote ${values.write}, signed with the test key ${key}`);
}
