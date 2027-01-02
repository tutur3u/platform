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
/** An offer that no installed app could update to in this time is withdrawn. */
export const PROOF = 3 * HOUR;
/** So many numbers above the highest one may be blocked before they exist. */
const AHEAD = 10;
/** So long people had the same commit as a Nightly, and nobody took it back. */
export const LIVED = 72 * HOUR;

/**
 * Keeps what a signing run has made. A rehearsal may sign a number again, so a
 * record belongs to one run. `event` is how GitHub says that the run started.
 */
export async function record(context, version, made) {
  const { bucket, run, tools, event, assertTools } = context;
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
  await assertTools({ tools });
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
 * The turn as spaces and tabs at the end, which no reader sees. So a list that is
 * put back never has an ETag of before, and a slower writer of any older turn can't
 * replace it.
 */
const ending = (turn) =>
  `\n${turn.toString(2).replaceAll('0', ' ').replaceAll('1', '\t')}`;

/** What a list names, whoever has written it. */
function versionIn(text) {
  try {
    const list = JSON.parse(text);
    return list.currentRelease ?? list.version;
  } catch {
    return undefined;
  }
}

/**
 * Brings both lists to what the state says, whoever began it. It looks at the
 * state after it has read a list and before it writes, so a change that came in
 * between always wins. A withdrawal looks at the lists even if all seems done, and
 * also replaces one of somebody else that names a withdrawn version.
 */
export async function settle(bucket, isBack = false) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { state, etag } = await snapshot(bucket);
    const { after } = await receiptOf(bucket, currentOf(state));
    let isOvertaken = false;
    let isChanged = false;
    let isUnknown = false;
    if (state.seen.length === 1 && !isBack) return state;
    for (const [name, key] of Object.entries(LISTS)) {
      const list = await bucket.get(key);
      const text = list && (await list.text());
      const isKnown =
        list &&
        (state.seen.some((one) => one[name] === text.trimEnd()) ||
          (isBack && state.withdrawn.includes(versionIn(text))));
      if (!isKnown) {
        // The other list may still name what was withdrawn.
        need(isBack, 409, 'other-lists');
        isUnknown = true;
        continue;
      }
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
      isChanged = true;
    }
    if (isOvertaken) continue;
    need(!isUnknown, 409, 'other-lists');
    if (state.seen.length === 1 && !isChanged) return state;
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

/** Only a rule that is switched on and not stopped lets anything out. */
export const isOn = (rule) => rule?.enabled === true && rule.stop === false;

/** The rule of the weekly release on main can stop all, or one Nightly. */
function assertRule(rule, { nightly }) {
  need(isOn(rule) && Array.isArray(rule.blocked), 423, 'stopped');
  need(!rule.blocked.includes(nightly), 409, 'nightly-blocked');
}

/** What has to hold before anything is opened, and again before the offer. */
async function assertMayMoveUp(context, signed) {
  const { readRule, readNightly, now, assertTools } = context;
  need(signed.event === 'schedule', 403, 'rehearsal');
  await assertTools(signed);
  const [rule, history] = await Promise.all([readRule(), readNightly()]);
  assertRule(rule, signed);
  assertLived(history, signed, now());
}

async function decide(context, version, { signing_run, clock }) {
  const { bucket } = context;
  need(typeof clock === 'boolean', 400, 'offer');
  const signed = await signedOf(bucket, version, signing_run);
  const { state, etag } = await snapshot(bucket);
  need(!state.stopped, 423, 'stopped');
  need(!state.withdrawn.includes(version), 409, 'withdrawn');
  // What was taken back does not come again under a higher number.
  need(
    !state.offers.some(
      ({ version: one, source, nightly }) =>
        state.withdrawn.includes(one) &&
        (source === signed.source || nightly === signed.nightly)
    ),
    409,
    'taken-back'
  );
  const known = state.offers.find((entry) => entry.version === version);
  if (known) {
    // The answer to the first call was lost, or its run broke off.
    need(known.signed === signing_run, 409, 'other-run');
    need(known === currentOf(state), 409, 'overtaken');
    return { signed, state, etag, known };
  }
  need(
    [state.highest, ...state.withdrawn.map(buildOf)].every(
      (build) => signed.build > build
    ),
    409,
    'overtaken'
  );
  need(state.seen.length === 1, 409, 'unfinished');
  // The one before has to be shown to work, or go back, before a next one.
  need(!state.unproven, 409, 'unproven');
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
  const { known, signed } = await decide(context, version, wanted);
  const { zip, dmg, nightly, source } = signed;
  const about = { nightly, source, zip, dmg };
  return { fine: version, repeated: Boolean(known), ...about };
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
  const { bucket, digestOf, now, run } = context;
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
      unproven: {
        ...{ version, run },
        until: new Date(now() + PROOF).toISOString(),
      },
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
export async function withdraw(bucket, version, isWanted = () => true) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { state, etag } = await snapshot(bucket);
    if (!isWanted(state)) return { withdrawn: null };
    const repeated = state.withdrawn.includes(version);
    if (!repeated) {
      const next = {
        ...state,
        turn: state.turn + 1,
        withdrawn: [...state.withdrawn, version],
      };
      // A slip must not use up every number there is.
      need(buildOf(version) <= state.highest + AHEAD, 403, 'number');
      if (next.unproven?.version === version) delete next.unproven;
      const left = currentOf(next);
      need(left, 409, 'nothing-before');
      if (left.version !== currentOf(state).version)
        next.seen = [...state.seen, (await receiptOf(bucket, left)).after];
      if (!(await write(bucket, next, { 'If-Match': etag }))) continue;
    }
    const { version: shown } = currentOf(await settle(bucket, true));
    return { withdrawn: version, shown, repeated };
  }
  need(false, 412, 'changed-meanwhile');
}

/** Changes the state, and looks again if somebody was faster. */
async function change(bucket, edit) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { state, etag } = await snapshot(bucket);
    const isNew = edit(state);
    if (!isNew || (await write(bucket, state, { 'If-Match': etag })))
      return !isNew;
  }
  need(false, 412, 'changed-meanwhile');
}

/** An installed app has updated itself to it. Only the workflow that offers says so. */
export async function confirm({ bucket }, version) {
  const repeated = await change(bucket, (state) => {
    need(currentOf(state).version === version, 409, 'not-offered');
    need(state.seen.length === 1, 409, 'unfinished');
    const isNew = Boolean(state.unproven);
    delete state.unproven;
    return isNew;
  });
  return { confirmed: version, repeated };
}

/**
 * Ends publishing in the same object as the offers, so an offer that runs at this
 * moment fails as well. Only `start` of by-hand.mjs lifts it.
 */
export async function stop({ bucket, run, now }) {
  const repeated = await change(bucket, (state) => {
    if (state.stopped) return false;
    state.stopped = { at: new Date(now()).toISOString(), run };
    return true;
  });
  return { stopped: true, repeated };
}
export async function resume(bucket) {
  const repeated = await change(bucket, (state) => {
    const wasStopped = Boolean(state.stopped);
    delete state.stopped;
    return wasStopped;
  });
  return { stopped: false, repeated };
}

/**
 * The timer of the Worker. It needs no run of GitHub that may have died. It also ends
 * a change that broke off after the state was written, such as a withdrawal.
 */
export async function endUnproven({ bucket, now }) {
  if (!(await bucket.head(STATE))) return { withdrawn: null };
  const { unproven, seen } = await stateOf(bucket);
  if (!unproven || now() < Date.parse(unproven.until)) {
    if (seen.length > 1) await settle(bucket, true);
    return { withdrawn: null };
  }
  return withdraw(bucket, unproven.version, (state) => Boolean(state.unproven));
}

/** The whole state, for a copy outside the bucket. It has nothing secret. */
export const copyOf = async ({ bucket }) => ({ copy: await stateOf(bucket) });

/**
 * Brings back a lost state from such a copy, and replaces none. What happened after
 * the copy is missing in it. So nothing is offered until a person has looked, and the
 * turn goes far beyond every one that there was.
 */
export async function restore({ bucket, run, now }, copy) {
  const state = {
    ...copy,
    turn: copy.turn + 1_000_000,
    stopped: { at: new Date(now()).toISOString(), run },
  };
  need(
    await write(bucket, state, { 'If-None-Match': '*' }),
    409,
    'still-there'
  );
  return { restored: true, stopped: true };
}

/**
 * Starts from the release that both lists name, once. `older` has both lists of
 * releases before it, the newest first, as they were public. Without one, the first
 * release could not be taken back.
 */
export async function importOnce(
  { bucket, run, now },
  { withdrawn, older = [] }
) {
  need(
    Array.isArray(withdrawn) && withdrawn.every((one) => ANY_VERSION.test(one)),
    400,
    'import'
  );
  need(!(await bucket.head(OLD_LIST)), 409, 'old-list');
  need(!(await bucket.head(STATE)), 409, 'imported-before');
  const after = await readLists(bucket);
  const { version } = releaseIn(after);
  const offers = [];
  for (const { feed, latest } of [after, ...older]) {
    const lists = { feed: feed.trimEnd(), latest: latest.trimEnd() };
    const { version: one, build, published } = releaseIn(lists);
    const key = `publication-receipts/${one}/import.json`;
    const about = { version: one, published, run, after: lists };
    const value = JSON.stringify({ schema: 1, app: APP, ...about });
    offers.push({ version: one, build, published, receipt: key });
    // Its files have to be there, or nobody could get it again.
    for (const { name, size } of Object.values(JSON.parse(latest).files)) {
      const file = await bucket.head(`fixed/${one}/${name}`);
      need(file?.size === size, 409, 'files');
    }
    await keepOnce(bucket, key, value, 'other-receipt');
  }
  const [{ build }] = offers;
  const highest = Math.max(build, ...withdrawn.map(buildOf));
  const state = {
    ...{ schema: 1, app: APP, turn: 0, highest, withdrawn },
    offers,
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
