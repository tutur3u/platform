// The rules of what people are offered as Tuturuuu. The gateway and by-hand.mjs
// both go through them. Installed apps read one list and the website another, so
// one private object says what both have to show. It is written first, and
// whoever changes the lists after that brings them to what it says.
import {
  isFile,
  isTime,
  keepOnce,
  MACOS,
  need,
  SHA,
} from '../desktop-nightly-gateway/requests.mjs';

export const APP = 'com.tuturuuu.desktop';
const NIGHTLY_APP = 'com.tuturuuu.desktop.nightly';
const ADDRESS = 'https://tuturuuu.com/desktop/download/';
export const STATE = 'publication/state.json';
/** What installed apps read, and what the website offers. Updates go first. */
export const LISTS = {
  feed: 'native/releases.json',
  latest: 'current/latest.json',
};
/** Version 1.0 reads this one. It is absent for good. */
const OLD_LIST = 'current/releases.json';
export const FILES = {
  zip: { name: 'Tuturuuu-macos-arm64.zip', type: 'application/zip' },
  dmg: {
    name: 'Tuturuuu-macos-arm64.dmg',
    type: 'application/x-apple-diskimage',
  },
};

/** 1.1.0 and 1.1.1 are older than this gateway, and 1.1.99 is never public. */
const VERSION = /^1\.1\.([2-9]|[1-8]\d|9[0-8])$/u;
const ANY_VERSION = /^1\.1\.(\d|[1-8]\d|9[0-8])$/u;
const NIGHTLY = /^1\.1\.\d{6}(?!00)\d{2}$/u;
const RUN = /^(?:[1-9]\d{0,19}|by-hand)$/u;
export const isVersion = (value) => VERSION.test(value ?? '');
export const buildOf = (version) =>
  10_100 + Number(ANY_VERSION.exec(version)[1]);

const HOUR = 3_600_000;
/** So long people had the same commit as a Nightly, and nobody took it back. */
export const LIVED = 72 * HOUR;

/**
 * Keeps what a signing run has made. A rehearsal may sign a number again, so a
 * record belongs to one run. `event` is how GitHub says that the run started.
 */
export async function record({ bucket, run, tools, event }, version, made) {
  need(made.app === APP, 409, 'channel');
  need(
    made.schema === 1 &&
      made.version === version &&
      made.build === buildOf(version) &&
      made.kind === 'weekly' &&
      NIGHTLY.test(made.nightly ?? '') &&
      SHA.test(made.source ?? '') &&
      MACOS.test(made.macos ?? '') &&
      isFile(made.zip) &&
      isFile(made.dmg),
    400,
    'record'
  );
  const only = ({ size, sha256 }) => ({ size, sha256 });
  const { kind, build, source, nightly, macos, zip, dmg } = made;
  const text = JSON.stringify({
    ...{ schema: 1, app: APP, kind, version, build, source, nightly, macos },
    ...{ zip: only(zip), dmg: only(dmg), run, tools, event },
  });
  const key = `signed/${version}/${run}.json`;
  const isNew = await keepOnce(bucket, key, text, 'signed-before');
  return { recorded: version, repeated: !isNew };
}

export async function signedOf(bucket, version, run) {
  need(RUN.test(run ?? ''), 400, 'run');
  const object = await bucket.get(`signed/${version}/${run}.json`);
  need(object, 409, 'not-signed');
  const signed = JSON.parse(await object.text());
  need(
    signed.app === APP && signed.version === version && signed.run === run,
    409,
    'not-signed'
  );
  return signed;
}

/** Where a file of this release goes, and what it has to be. */
export const fileOf = (signed, kind) => ({
  key: `fixed/${signed.version}/${FILES[kind].name}`,
  type: FILES[kind].type,
  ...signed[kind],
});

/** Both lists, from the record alone. */
function listsOf({ version, build, macos, zip, dmg }, published) {
  const files = {
    image: { name: FILES.dmg.name, ...dmg },
    zip: { name: FILES.zip.name, ...zip },
  };
  const updateTo = {
    version,
    pub_date: published,
    name: version,
    notes: '',
    url: `${ADDRESS}${version}/${FILES.zip.name}`,
    sha256: zip.sha256,
    size: zip.size,
  };
  return {
    feed: JSON.stringify({
      currentRelease: version,
      releases: [{ version, updateTo }],
    }),
    latest: JSON.stringify({
      ...{ version, build, published, name: 'Tuturuuu', app: APP },
      ...{ processor: 'arm64', macos, files },
    }),
  };
}

/** One release, the same in both lists. */
function releaseIn({ feed, latest }) {
  const shown = JSON.parse(latest);
  const { currentRelease, releases } = JSON.parse(feed);
  const { zip, image } = shown.files ?? {};
  const [{ updateTo } = {}, ...more] = releases ?? [];
  const fine =
    shown.app === APP &&
    ANY_VERSION.test(shown.version) &&
    buildOf(shown.version) === shown.build &&
    isTime(shown.published) &&
    zip?.name === FILES.zip.name &&
    image?.name === FILES.dmg.name &&
    [zip, image].every(({ size, sha256 }) => isFile({ size, sha256 })) &&
    currentRelease === shown.version &&
    more.length === 0 &&
    updateTo?.version === shown.version &&
    updateTo.url === `${ADDRESS}${shown.version}/${FILES.zip.name}` &&
    updateTo.sha256 === zip.sha256 &&
    updateTo.size === zip.size &&
    updateTo.pub_date === shown.published;
  if (!fine) throw new Error('The lists of Stable name no clear release');
  return shown;
}

const isLists = (lists) =>
  Object.keys(lists ?? {})
    .sort()
    .join() === 'feed,latest' &&
  Object.values(lists).every((text) => typeof text === 'string');

/**
 * `offers` are all releases that people had since the start, the newest first.
 * `highest` only rises. `seen` holds what either list may show at the moment: one
 * entry when all is done, and more while a change is not finished.
 */
function decode(text) {
  const state = JSON.parse(text);
  const { schema, app, turn, highest, withdrawn, offers, seen } = state;
  const fine =
    schema === 1 &&
    app === APP &&
    Number.isSafeInteger(turn) &&
    turn >= 0 &&
    Array.isArray(withdrawn) &&
    withdrawn.every((version) => ANY_VERSION.test(version)) &&
    Array.isArray(offers) &&
    offers.length > 0 &&
    offers.every(
      ({ version, build, receipt }, index) =>
        ANY_VERSION.test(version) &&
        buildOf(version) === build &&
        typeof receipt === 'string' &&
        (index === 0 || offers[index - 1].build > build)
    ) &&
    Number.isSafeInteger(highest) &&
    highest >= offers[0].build &&
    Array.isArray(seen) &&
    seen.length > 0 &&
    seen.length <= 9 &&
    seen.every(isLists) &&
    offers.some(({ version }) => !withdrawn.includes(version));
  if (!fine) throw new Error('Invalid state of Stable');
  return state;
}

async function snapshot(bucket) {
  const object = await bucket.get(STATE);
  need(object, 409, 'import-first');
  return {
    state: decode(await object.text()),
    etag: object.httpEtag,
  };
}
export const stateOf = async (bucket) => (await snapshot(bucket)).state;

async function write(bucket, state, condition) {
  const text = JSON.stringify(state);
  decode(text);
  return Boolean(
    await bucket.put(STATE, text, {
      onlyIf: new Headers(condition),
      httpMetadata: { contentType: 'application/json' },
    })
  );
}

/** The newest release that nobody took back. */
export const currentOf = ({ offers, withdrawn }) =>
  offers.find(({ version }) => !withdrawn.includes(version));

async function receiptOf(bucket, { version, receipt }) {
  const object = await bucket.get(receipt);
  need(object, 409, 'receipt-missing');
  const value = JSON.parse(await object.text());
  need(value.version === version && isLists(value.after), 409, 'receipt');
  return value;
}

async function readLists(bucket) {
  const objects = await Promise.all(
    Object.values(LISTS).map((key) => bucket.get(key))
  );
  need(objects.every(Boolean), 409, 'other-lists');
  const [feed, latest] = await Promise.all(
    objects.map(async (object) => (await object.text()).trimEnd())
  );
  return { feed, latest };
}

/**
 * Spaces at the end that differ from turn to turn. So a list that is put back has
 * another ETag than before, and a slower writer of an older turn can't replace it.
 */
const ending = (turn) => `\n${' '.repeat(turn % 8)}`;

/**
 * Brings both lists to what the state says, whoever began it. It looks at the
 * state after it has read a list and before it writes, so a change that came in
 * between always wins.
 */
export async function settle(bucket) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { state, etag } = await snapshot(bucket);
    const { after } = await receiptOf(bucket, currentOf(state));
    let isOvertaken = false;
    if (state.seen.length === 1) return state;
    for (const [name, key] of Object.entries(LISTS)) {
      const list = await bucket.get(key);
      const text = list && (await list.text());
      need(
        list && state.seen.some((one) => one[name] === text.trimEnd()),
        409,
        'other-lists'
      );
      const wanted = after[name] + ending(state.turn);
      if (text === wanted) continue;
      isOvertaken = (await bucket.head(STATE))?.httpEtag !== etag;
      if (isOvertaken) break;
      const made = await bucket.put(key, wanted, {
        onlyIf: new Headers({ 'If-Match': list.httpEtag }),
        httpMetadata: { contentType: 'application/json' },
      });
      isOvertaken = !made;
      if (isOvertaken) break;
    }
    if (isOvertaken) continue;
    const done = { ...state, seen: [after] };
    if (await write(bucket, done, { 'If-Match': etag })) return done;
  }
  need(false, 412, 'changed-meanwhile');
}

/** People had this commit as a Nightly for long enough, and have it still. */
export function assertLived(history, { nightly, source }, now, lived = LIVED) {
  need(
    history?.schema === 1 &&
      history.app === NIGHTLY_APP &&
      history.complete === true &&
      Array.isArray(history.blocked) &&
      Array.isArray(history.releases),
    409,
    'nightly-unclear'
  );
  const entry = history.releases.find(({ version }) => version === nightly);
  need(entry && entry.source === source, 409, 'nightly-other');
  need(
    entry.withdrawn === undefined && !history.blocked.includes(nightly),
    409,
    'nightly-withdrawn'
  );
  need(
    isTime(entry.published) && now - Date.parse(entry.published) >= lived,
    409,
    'nightly-too-new'
  );
}

/** The rule of the weekly release on main can stop all, or one Nightly. */
function assertRule(rule, { nightly }) {
  need(rule?.stop === false && Array.isArray(rule.blocked), 423, 'stopped');
  need(!rule.blocked.includes(nightly), 409, 'nightly-blocked');
}

/** What has to hold before anything is opened, and again before the offer. */
async function assertMayMoveUp({ readRule, readNightly, now }, signed) {
  need(signed.event === 'schedule', 403, 'rehearsal');
  const [rule, history] = await Promise.all([readRule(), readNightly()]);
  assertRule(rule, signed);
  assertLived(history, signed, now());
}

async function decide(context, version, { signing_run, clock }) {
  const { bucket } = context;
  need(typeof clock === 'boolean', 400, 'offer');
  const signed = await signedOf(bucket, version, signing_run);
  const { state, etag } = await snapshot(bucket);
  need(!state.withdrawn.includes(version), 409, 'withdrawn');
  const known = state.offers.find((entry) => entry.version === version);
  if (known) {
    // The answer to the first call was lost, or its run broke off.
    need(known.signed === signing_run, 409, 'other-run');
    need(known === currentOf(state), 409, 'overtaken');
    return { signed, state, etag, known };
  }
  need(signed.build > state.highest, 409, 'overtaken');
  need(state.seen.length === 1, 409, 'unfinished');
  const shown = await readLists(bucket);
  need(
    shown.feed === state.seen[0].feed && shown.latest === state.seen[0].latest,
    409,
    'other-lists'
  );
  need(!(await bucket.head(OLD_LIST)), 409, 'old-list');
  await assertMayMoveUp(context, signed);
  return { signed, state, etag };
}

/** Writes nothing. The job that opens the files waits for this answer. */
export async function ask(context, version, wanted) {
  const { known } = await decide(context, version, wanted);
  return { fine: version, repeated: Boolean(known) };
}

/** Kept before anybody sees the release. The way back by hand starts from it. */
async function keepReceipt({ bucket, run, now }, signed, before) {
  const key = `publication-receipts/${signed.version}/${run}.json`;
  const there = await bucket.get(key);
  if (there) {
    const kept = JSON.parse(await there.text());
    need(
      kept.signed.run === signed.run &&
        kept.before.feed === before.feed &&
        kept.before.latest === before.latest,
      409,
      'other-receipt'
    );
    return { key, ...kept };
  }
  const published = new Date(now()).toISOString();
  const receipt = {
    schema: 1,
    app: APP,
    version: signed.version,
    published,
    run,
    signed,
    before,
    after: listsOf(signed, published),
  };
  await keepOnce(bucket, key, JSON.stringify(receipt), 'other-receipt');
  return { key, ...receipt };
}

/** Offers a recorded release whose files are stored, once. */
export async function offer(context, version, wanted) {
  const { bucket, digestOf } = context;
  const { signed, state, etag, known } = await decide(context, version, wanted);
  if (!known) {
    for (const kind of Object.keys(FILES)) {
      const { key, size, sha256 } = fileOf(signed, kind);
      const object = await bucket.get(key);
      need(object && object.size === size, 409, 'files');
      need((await digestOf(object.body)) === sha256, 409, 'files');
    }
    const receipt = await keepReceipt(context, signed, state.seen[0]);
    // Reading both files takes a while, so all of this is asked once more.
    await assertMayMoveUp(context, signed);
    const { build, source, nightly } = signed;
    const entry = {
      ...{ version, build, source, nightly },
      ...{ published: receipt.published, signed: signed.run },
      receipt: receipt.key,
    };
    const next = {
      ...state,
      turn: state.turn + 1,
      highest: build,
      offers: [entry, ...state.offers],
      seen: [...state.seen, receipt.after],
    };
    need(
      await write(bucket, next, { 'If-Match': etag }),
      412,
      'changed-meanwhile'
    );
  }
  const current = currentOf(await settle(bucket));
  need(current.version === version, 409, 'withdrawn');
  const receipt = await receiptOf(bucket, current);
  return { published: current.published, repeated: Boolean(known), receipt };
}

/**
 * Ends the offer of a release. It is on the list of withdrawn ones before an
 * older release comes back, so nothing can offer it again. Installed copies stay.
 */
export async function withdraw(bucket, version) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { state, etag } = await snapshot(bucket);
    const repeated = state.withdrawn.includes(version);
    if (!repeated) {
      const next = {
        ...state,
        turn: state.turn + 1,
        withdrawn: [...state.withdrawn, version],
      };
      const left = currentOf(next);
      need(left, 409, 'nothing-before');
      if (left.version !== currentOf(state).version)
        next.seen = [...state.seen, (await receiptOf(bucket, left)).after];
      if (!(await write(bucket, next, { 'If-Match': etag }))) continue;
    }
    const { version: shown } = currentOf(await settle(bucket));
    return { withdrawn: version, shown, repeated };
  }
  need(false, 412, 'changed-meanwhile');
}

/** Starts from the release that both lists name, once. */
export async function importOnce({ bucket, run, now }, { withdrawn }) {
  need(
    Array.isArray(withdrawn) && withdrawn.every((one) => ANY_VERSION.test(one)),
    400,
    'import'
  );
  need(!(await bucket.head(OLD_LIST)), 409, 'old-list');
  need(!(await bucket.head(STATE)), 409, 'imported-before');
  const after = await readLists(bucket);
  const { version, build, published } = releaseIn(after);
  const key = `publication-receipts/${version}/import.json`;
  const value = { schema: 1, app: APP, version, published, run, after };
  await keepOnce(bucket, key, JSON.stringify(value), 'other-receipt');
  const highest = Math.max(build, ...withdrawn.map(buildOf));
  const state = {
    ...{ schema: 1, app: APP, turn: 0, highest, withdrawn },
    offers: [{ version, build, published, receipt: key }],
    seen: [after],
    imported: new Date(now()).toISOString(),
  };
  need(
    await write(bucket, state, { 'If-None-Match': '*' }),
    409,
    'imported-before'
  );
  return { imported: version };
}
