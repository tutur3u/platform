// Signs the notice that installed Mac apps read from releases-2.json of the lumen-latest release, or takes it back.
// Apps before 0.7.3 read releases.json there, which stays at 0.7.3. A notice for them goes into that file.
// Both files share one sequence of numbers: an app ignores a number that isn't higher than the last one it kept.
// It uploads nothing. Without --write it only shows what it would sign, and does not open the key.
//
//   node release/notice.mjs releases-2.json --number 1 --until 2027-01-24 --systems mac-arm64 --data stays
//   LUMEN_RELEASE_KEY=path/to/key node release/notice.mjs releases-2.json ... --write new/releases-2.json
//
// Take it back with the next number and --systems none. A later release brings a releases-2.json without the notice.
import { sign } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { atOldAddress, LAST_AT_OLD_ADDRESS } from '../../../../scripts/lumen-release/release-files.mjs';

const { DATA, over, PREFIX, readNotice, SYSTEMS } = createRequire(import.meta.url)('../desktop/notice.cjs');
const LONGEST = 90 * 24 * 60 * 60 * 1000;

/** The text to sign, once everything in it is as the app expects it and newer than what `feed` holds. */
export function planNotice(feed, { number, until, systems, data }, trusted, now = Date.now()) {
  if (!/^\d+\.\d+\.\d+$/u.test(feed?.currentRelease ?? '') || !Array.isArray(feed.releases)) throw new Error('This is not a releases.json of Lumen');
  if (!/^[1-9]\d{0,8}$/u.test(number ?? '')) throw new Error('Pass --number as a whole number from 1');
  if (!DATA.includes(data)) throw new Error(`Pass --data as one of: ${DATA.join(', ')}`);
  const names = systems === 'none' ? [] : (systems ?? '').split(',');
  if (new Set(names).size !== names.length || !names.every((name) => SYSTEMS.includes(name))) throw new Error(`Pass --systems as none, or some of: ${SYSTEMS.join(',')}`);
  const end = /^\d{4}-\d\d-\d\d$/u.test(until ?? '') ? Date.parse(`${until}T00:00:00Z`) : NaN;
  if (Number.isNaN(end) || new Date(end).toISOString().slice(0, 10) !== until) throw new Error('Pass --until as YYYY-MM-DD');
  if (over(until, now) || end > now + LONGEST) throw new Error('--until must lie within the next 90 days');
  if (feed.notice !== undefined) {
    const before = readNotice(feed.notice, trusted);
    if (!before) throw new Error('The notice in this file is not valid. Take a fresh releases.json');
    if (Number(number) <= before.number) throw new Error(`Number ${before.number} is already out. Pass a higher one`);
  }
  return JSON.stringify({ number: Number(number), until, systems: names, data });
}

/** Refuses the name that Mac apps before 0.7.3 read for a version that they must not be led to. */
export function checkName(file, { currentRelease }) {
  if (basename(file).toLowerCase() === 'releases.json' && !atOldAddress(currentRelease))
    throw new Error(`releases.json never names a version above ${LAST_AT_OLD_ADDRESS}. Call the file releases-2.json`);
}

/** The same feed with the signed notice, read back the way the app reads it. */
export function signNotice(feed, text, key, trusted) {
  const notice = { text, signature: sign(null, Buffer.from(PREFIX + text), key).toString('base64') };
  if (!readNotice(notice, trusted)) throw new Error('The app would not accept this notice. Is this the release key?');
  return { ...feed, notice };
}

// The real path, because Node names this file by it when the script is started through a link such as /tmp on a Mac.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(['number', 'until', 'systems', 'data', 'write'].map((name) => [name, { type: 'string' }])) });
  if (positionals.length !== 1) throw new Error('Pass one releases.json');
  const feed = JSON.parse(await readFile(positionals[0], 'utf8'));
  const text = planNotice(feed, values);
  for (const file of [positionals[0], values.write]) if (file) checkName(file, feed);
  console.log(`Lumen ${feed.currentRelease}, ${feed.notice ? `replaces ${feed.notice.text}` : 'no notice in this file. If one was ever out, the number must be higher, also than one in the other file'}`);
  console.log(`${values.write ? 'Signs' : 'Would sign'} ${text}`);
  if (values.write) {
    if (!process.env.LUMEN_RELEASE_KEY) throw new Error('Name the key file in LUMEN_RELEASE_KEY');
    const signed = signNotice(feed, text, await readFile(process.env.LUMEN_RELEASE_KEY, 'utf8'));
    await writeFile(values.write, `${JSON.stringify(signed, null, 2)}\n`, { flag: 'wx' });
    console.log(`Wrote ${values.write}. Nothing is uploaded`);
  }
}
