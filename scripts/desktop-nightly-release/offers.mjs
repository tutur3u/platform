// Usage: offers.mjs
// Saves the public list of every Nightly that people were offered for this job.
// The publication service writes the list. It holds no secret and needs no key.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ID, IDENTIFIER, LINE } from './contract.mjs';

/**
 * Where the list is public. Without an address, history/ alone says what was
 * offered, and only an approval file can let a build be signed.
 */
export const ADDRESS = null;

const MAX_BYTES = 4_000_000;
const COMMIT = /^[a-f0-9]{40}$/u;
const VERSION = new RegExp(`^${LINE.replace('.', '\\.')}\\.(\\d{8})$`, 'u');
const numberIn = (version) => {
  const [, number] = VERSION.exec(version ?? '') ?? [];
  assert.ok(number, 'Not the version of a Nightly');
  return Number(number);
};

/**
 * All offers, the newest first, and the numbers that were taken back before
 * anybody was offered them. `news` is the record of what people were told.
 */
export function offersIn(text, now = Date.now()) {
  const { releases, blocked, ...rest } = JSON.parse(text);
  // `complete` is the promise that no old entry was left out.
  assert.deepEqual(rest, { schema: 1, app: IDENTIFIER, complete: true });
  assert.ok(Array.isArray(releases) && Array.isArray(blocked));
  let before = Infinity;
  const offers = releases.map(
    ({ version, build, source, published, withdrawn = false, news = null }) => {
      assert.equal(numberIn(version), build, 'Another number');
      assert.ok(build < before, 'The list has another order');
      before = build;
      assert.match(source ?? '', COMMIT, 'An offer without its commit');
      assert.ok(Date.parse(published) <= now, 'An offer without a time');
      assert.equal(typeof withdrawn, 'boolean');
      if (news !== null) {
        assert.equal(news.version, version, 'News of another build');
        assert.equal(news.number, build, 'News of another build');
        assert.ok(Date.parse(news.at) <= now && news.changes.length > 0);
        for (const { id } of news.changes) assert.match(id, ID);
      }
      return { version, build, source, published, withdrawn, news };
    }
  );
  return { releases: offers, blocked: blocked.map(numberIn) };
}

/** Null without an address. Everything unclear is an error. */
export async function readOffers(address = ADDRESS, send = fetch) {
  if (address === null) return null;
  const response = await send(address, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(response.status, 200, 'The list of offers is not there');
  const text = await response.text();
  assert.ok(text.length <= MAX_BYTES, 'The list of offers is too long');
  offersIn(text);
  return text;
}

const saved = () => join(process.env.RUNNER_TEMP, 'offers.json');
export const saveOffers = (text) =>
  text === null ? undefined : writeFileSync(saved(), text);
/** What this job saved last. */
export const savedOffers = () =>
  ADDRESS === null ? null : offersIn(readFileSync(saved(), 'utf8'));

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  saveOffers(await readOffers());
