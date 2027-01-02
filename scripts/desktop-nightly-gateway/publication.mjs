// The rules of what people are offered as Tuturuuu (Nightly). The gateway and
// by-hand.mjs both go through them, so a release by hand can do no more than one
// by a workflow. Everything that is offered stands in one object, which is
// replaced only if nobody changed it meanwhile.
import {
  decodePublication,
  PUBLICATION_KEY,
} from '../lumen-packs/publication-state.mjs';
import { isFile, isTime, keepOnce, MACOS, need, SHA } from './requests.mjs';

export const APP = 'com.tuturuuu.desktop.nightly';
const NAME = 'Tuturuuu (Nightly)';
const ADDRESS = 'https://tuturuuu.com/desktop/nightly/';
const VERSION = /^1\.1\.(\d{6}(?!00)\d{2})$/u;
export const isVersion = (value) => VERSION.test(value ?? '');
export const buildOf = (version) => Number(VERSION.exec(version)[1]);
export const FILES = {
  zip: {
    name: 'Tuturuuu-Nightly-macos-arm64.zip',
    type: 'application/zip',
  },
  dmg: {
    name: 'Tuturuuu-Nightly-macos-arm64.dmg',
    type: 'application/x-apple-diskimage',
  },
};
/**
 * The download Worker that is live refuses a longer history, for everybody. So
 * this stays below the limit of publication-state.mjs until that Worker has it.
 */
const MOST = 50;
const DAY = 86_400_000;
/** A Nightly may wait this many days for its checks before it is offered. */
const WAIT = 2;
const ID = /^[a-z0-9-]+$/u;

const vietnamDay = (time) =>
  new Date(time + 7 * 3_600_000).toISOString().slice(2, 10).replaceAll('-', '');

/** What people were told in this build, as the finished app has it. */
function isNews(news, version) {
  return (
    news?.version === version &&
    news.number === buildOf(version) &&
    Number.isFinite(Date.parse(news.at)) &&
    Array.isArray(news.changes) &&
    news.changes.length > 0 &&
    news.changes.every((change) => ID.test(change?.id ?? ''))
  );
}

/** Reads the one object. Whatever is not as written here offers nothing new. */
export function decode(text) {
  const state = decodePublication(text, APP);
  const { complete, blocked, releases } = state.history;
  const fine =
    complete === true &&
    Array.isArray(blocked) &&
    blocked.every(isVersion) &&
    releases.every(
      ({ version, build, news }) =>
        isVersion(version) &&
        buildOf(version) === build &&
        (news === null || isNews(news, version))
    );
  if (!fine) throw new Error('Invalid Nightly history');
  // The older way by hand keeps its blocked versions beside the history.
  state.history.blocked = [...new Set([...blocked, ...(state.blocked ?? [])])];
  delete state.blocked;
  return state;
}

/** Without the object nobody knows which numbers people had. */
async function snapshot(bucket) {
  const object = await bucket.get(PUBLICATION_KEY);
  need(object, 409, 'import-first');
  return {
    state: decode(await object.text()),
    onlyIf: new Headers({ 'If-Match': object.httpEtag }),
  };
}
export const stateOf = async (bucket) => (await snapshot(bucket)).state;

async function write(bucket, onlyIf, state) {
  const text = JSON.stringify(state);
  decode(text);
  return Boolean(
    await bucket.put(PUBLICATION_KEY, text, {
      onlyIf,
      httpMetadata: { contentType: 'application/json' },
    })
  );
}

/** A number of another day is a mistake, or an old run. */
export const assertDay = (version, now) =>
  need(
    Array.from({ length: WAIT + 1 }, (_, back) =>
      vietnamDay(now - back * DAY)
    ).includes(version.slice(4, 10)),
    403,
    'day'
  );

/**
 * Keeps what the signing run has made. No file is taken without it, and nothing
 * can change it: a second signing of a number is refused.
 */
export async function record({ bucket, now, run, tools }, version, made) {
  assertDay(version, now());
  need(made.app === APP, 409, 'channel');
  need(
    made.schema === 1 &&
      made.version === version &&
      made.build === buildOf(version) &&
      SHA.test(made.source ?? '') &&
      MACOS.test(made.macos ?? '') &&
      isFile(made.zip) &&
      isFile(made.dmg) &&
      isNews(made.news, version),
    400,
    'record'
  );
  const only = ({ size, sha256 }) => ({ size, sha256 });
  const text = JSON.stringify({
    schema: 1,
    app: APP,
    version,
    build: buildOf(version),
    source: made.source,
    macos: made.macos,
    zip: only(made.zip),
    dmg: only(made.dmg),
    news: made.news,
    run,
    tools,
  });
  const key = `signed/${version}.json`;
  const isNew = await keepOnce(bucket, key, text, 'signed-before');
  return { recorded: version, repeated: !isNew };
}

export async function signedOf(bucket, version) {
  const object = await bucket.get(`signed/${version}.json`);
  need(object, 409, 'not-signed');
  const signed = JSON.parse(await object.text());
  need(signed.app === APP && signed.version === version, 409, 'not-signed');
  return signed;
}

/** Where a file of this build goes, and what it has to be. */
export const fileOf = (signed, kind) => ({
  key: `fixed/${signed.version}/${FILES[kind].name}`,
  type: FILES[kind].type,
  ...signed[kind],
});

/** Both lists and the entry of the history, from the record of one build. */
function listsOf(signed, published) {
  const { version, build, source, macos, zip, dmg, news } = signed;
  const files = {
    image: { name: FILES.dmg.name, ...dmg },
    zip: { name: FILES.zip.name, ...zip },
  };
  return {
    latest: {
      version,
      build,
      published,
      name: NAME,
      app: APP,
      processor: 'arm64',
      macos,
      commit: source,
      files,
    },
    feed: {
      currentRelease: version,
      releases: [
        {
          version,
          updateTo: {
            version,
            pub_date: published,
            name: version,
            notes: '',
            url: `${ADDRESS}${version}/${FILES.zip.name}`,
            sha256: zip.sha256,
            size: zip.size,
          },
        },
      ],
    },
    entry: { version, build, source, zip: files.zip, published, news },
  };
}

/** A lasting record of what was offered, which the lock of the bucket keeps. */
async function keepReceipt(bucket, { latest, receipt }) {
  if (!latest || !receipt) return;
  const { version, build, published, commit, files } = latest;
  await keepOnce(
    bucket,
    `publication-receipts/${version}.json`,
    JSON.stringify({
      schema: 1,
      version,
      build,
      source: commit,
      files,
      published,
      evidence: receipt,
    }),
    'other-receipt'
  );
}

/**
 * Whether a recorded build may be offered now, apart from its files. The caller
 * names the version and the run that signed it. `hotfix` is the whole commit: it
 * lifts the rule of one offer a day. `clock` can only forbid, because the word of
 * a caller about itself proves nothing.
 */
async function decide(
  { bucket, now },
  version,
  { signing_run, hotfix, clock }
) {
  assertDay(version, now());
  need(typeof clock === 'boolean', 400, 'offer');
  need(hotfix === undefined || !clock, 403, 'clock');
  const signed = await signedOf(bucket, version);
  need(signing_run === signed.run, 409, 'other-run');
  need(hotfix === undefined || hotfix === signed.source, 409, 'hotfix');
  const { state, onlyIf } = await snapshot(bucket);
  const { releases, blocked } = state.history;
  const known = releases.find((entry) => entry.version === version);
  need(!known?.withdrawn && !blocked.includes(version), 409, 'withdrawn');
  if (known) {
    // The answer to the first call was lost. Nothing is offered again.
    const same = listsOf(signed, known.published);
    need(
      JSON.stringify(state.latest) === JSON.stringify(same.latest),
      409,
      'overtaken'
    );
    return { signed, state, onlyIf, known };
  }
  need(!releases[0] || signed.build > releases[0].build, 409, 'overtaken');
  need(releases.length < MOST, 409, 'history-full');
  const today = vietnamDay(now());
  need(
    hotfix !== undefined ||
      !releases.some(
        (entry) =>
          !entry.withdrawn && vietnamDay(Date.parse(entry.published)) === today
      ),
    409,
    'already-today'
  );
  return { signed, state, onlyIf };
}

/** Writes nothing. The job that opens the files waits for this answer. */
export async function ask(context, version, wanted) {
  const { known } = await decide(context, version, wanted);
  return { fine: version, repeated: Boolean(known) };
}

/** Offers a recorded build whose files are stored, once. */
export async function offer(context, version, wanted) {
  const { bucket, now, run, stopped, digestOf } = context;
  const { signed, state, onlyIf, known } = await decide(
    context,
    version,
    wanted
  );
  if (known) {
    await keepReceipt(bucket, state);
    return { published: known.published, repeated: true };
  }
  const { releases } = state.history;
  for (const kind of Object.keys(FILES)) {
    const { key, size, sha256 } = fileOf(signed, kind);
    const object = await bucket.get(key);
    need(object && object.size === size, 409, 'files');
    need((await digestOf(object.body)) === sha256, 409, 'files');
  }
  await keepReceipt(bucket, state);
  // Reading both files takes a while, so the switch is read once more.
  need(!(await stopped()), 423, 'stopped');
  const published = new Date(now()).toISOString();
  const { latest, feed, entry } = listsOf(signed, published);
  const next = {
    ...state,
    latest,
    feed,
    receipt: { signed: signed.run, published: run },
    history: { ...state.history, releases: [entry, ...releases] },
  };
  need(await write(bucket, onlyIf, next), 412, 'changed-meanwhile');
  // The offer stands. A missing receipt is written by the next call.
  await keepReceipt(bucket, next).catch(() => {});
  return { published, repeated: false };
}

/**
 * Ends the offer. The files and installed copies stay, and the next Nightly is a
 * higher one. A version that was never offered is blocked from then on.
 */
export async function withdraw(bucket, version) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { state, onlyIf } = await snapshot(bucket);
    const { releases, blocked } = state.history;
    const entry = releases.find((it) => it.version === version);
    if (entry?.withdrawn || blocked.includes(version))
      return { withdrawn: version, repeated: true };
    if (entry) entry.withdrawn = true;
    else blocked.push(version);
    const ended = { latest: state.latest, receipt: state.receipt };
    const isOffered = state.latest?.version === version;
    if (isOffered) {
      state.latest = null;
      state.feed = null;
      delete state.receipt;
    }
    if (!(await write(bucket, onlyIf, state))) continue;
    // Only a record. It must not keep a withdrawal from ending well.
    if (isOffered) await keepReceipt(bucket, ended).catch(() => {});
    return { withdrawn: version, repeated: false };
  }
  need(false, 412, 'changed-meanwhile');
}

/** What is offered by the older way, in two lists, or null. */
async function oldLists(bucket) {
  const [latest, feed] = await Promise.all(
    ['current/latest.json', 'current/releases.json'].map((key) =>
      bucket.get(key)
    )
  );
  if (!latest && !feed) return null;
  need(latest && feed, 409, 'half-published');
  return {
    latest: JSON.parse(await latest.text()),
    feed: JSON.parse(await feed.text()),
  };
}

/**
 * Starts the history, once. `releases` are all that people were offered before,
 * the newest first, and `blocked` the numbers that nobody may ever get. What the
 * older lists offer now has to stand on top and goes on being offered.
 */
export async function importOnce(bucket, { releases, blocked }) {
  need(Array.isArray(releases) && Array.isArray(blocked), 400, 'import');
  const old = await oldLists(bucket);
  const state = {
    schema: 1,
    latest: old?.latest ?? null,
    feed: old?.feed ?? null,
    history: {
      schema: 1,
      app: APP,
      complete: true,
      blocked,
      releases: releases.map((entry) => ({ ...entry, news: null })),
    },
  };
  if (old) {
    const { version, build, commit, files, published } = old.latest;
    const update = old.feed.releases?.[0]?.updateTo;
    need(
      isVersion(version) &&
        buildOf(version) === build &&
        files?.zip?.name === FILES.zip.name &&
        update?.url === `${ADDRESS}${version}/${FILES.zip.name}` &&
        update.sha256 === files.zip.sha256 &&
        releases[0]?.version === version &&
        releases[0].source === commit &&
        releases[0].published === published &&
        releases[0].zip?.sha256 === files.zip.sha256,
      409,
      'other-lists'
    );
  }
  need(
    releases.every(
      ({ zip, published }) =>
        isTime(published) &&
        zip?.name === FILES.zip.name &&
        isFile({ size: zip.size, sha256: zip.sha256 })
    ),
    400,
    'import'
  );
  const isNew = await write(
    bucket,
    new Headers({ 'If-None-Match': '*' }),
    state
  );
  need(isNew, 409, 'imported-before');
  return { imported: releases.length, offered: old?.latest.version ?? null };
}
