// What one Stable release is: the app that people have, one version on. Every
// script here reads the request through this file. `one-off.mjs` decides
// whether a run may do anything at all, from a checkout with only the scripts,
// so nothing here may read the app.
import assert from 'node:assert/strict';

/** Version 1.0 has the same names, so an update finds its data and sign-in. */
export const PUBLIC = {
  id: 'com.tuturuuu.desktop',
  product: 'Tuturuuu',
  data: 'Tuturuuu Desktop',
  browser: 'TuturuuuDesktop',
  releases: 'https://tuturuuu.com/desktop/download/',
};

/**
 * The list of updates that each app reads, below `releases`. The public list of
 * version 1.0 stays empty: people come from there by hand. Every version from
 * 1.1.0 on reads the other list, so nothing on it ever reaches version 1.0.
 */
export const LISTS = {
  older: 'latest/releases.json',
  release: 'native/releases.json',
};

/**
 * The public versions that people come from, with the sums of their zips. The
 * check of a version with `byHand` replaces it from the disk image, as people
 * do. The others let the updater of the older app do it. A version with
 * `isNative` already has the pages, the list and the data of the release.
 */
export const OLDER = {
  '1.0.0': {
    version: '1.0.0',
    byHand: true,
    build: '10000',
    engine: '0.7.0',
    size: 171473965,
    sha256: '9b653d0ed9594479394b72d30248f0805bd57aca40449bd27316f50355bae52b',
  },
  '1.0.3': {
    version: '1.0.3',
    byHand: false,
    build: '10003',
    engine: '0.7.1',
    size: 171517409,
    sha256: '8b3c156f10f20fddc0b391900239b83314a7f8ecfabf9e1a0d772bd2a9c6c7e6',
  },
  '1.1.0': {
    version: '1.1.0',
    byHand: false,
    isNative: true,
    build: '10100',
    engine: '0.7.0',
    size: 177693536,
    sha256: '5cfb4cd2e8b3d1e39ff4f71a5c6637c93d8db388ebef052d5da3ffe9ced5b562',
  },
  '1.1.1': {
    version: '1.1.1',
    byHand: false,
    isNative: true,
    build: '10101',
    engine: '0.7.0',
    size: 177698607,
    sha256: '9b0e65177e6ac929a57a396dd534a3058e6c1d98f4c690fc94878d38fa85ea3a',
  },
};

/** The one version that this adapter makes for people. */
export const RELEASE = { version: '1.1.2', build: '10102' };
/**
 * A signed 1.1.1 that nobody gets: its app could fail to open again after being
 * put in Applications. Its one green repetition doesn't count as a made version,
 * and no path accepts the files of its signing.
 */
export const WITHDRAWN = { signing: '52996230036', repetition: '53020780020' };
/**
 * The same source once more under a number that is never public. It only shows
 * that the release can update itself. Repeats leave its locked file to expire.
 */
export const SUCCESSOR = { version: '1.1.99', build: '10199' };

/**
 * After these times a run may do no more of it, whatever an approval says:
 * build, sign and seal, then try the sealed files, then write the receipt. Only
 * the deletion of files may come later, and it is red then.
 */
export const LIMITS = {
  make: '2027-01-04T11:00:00Z',
  try: '2027-01-04T13:00:00Z',
  close: '2027-01-04T14:00:00Z',
};
// The trial-only window ends before the successor expires.
export const RECHECK_LIMITS = {
  try: '2027-01-05T10:00:00Z',
  close: '2027-01-05T11:00:00Z',
};
/** Each is tried on a fresh Mac, which updates while nobody uses it, or may not. */
export const IDLE_CASES = ['draft', 'answer', 'clean', 'deleted'];
/**
 * People on this version whose first project is in Recently deleted, each way on
 * a Mac of its own. `deleted-trial.mjs` says what each of them does.
 */
export const DELETED = {
  from: '1.1.1',
  ways: ['restart', 'quit', 'idle', 'reopen'],
  /**
   * How the app ends, and when somebody opens it again: so many ms after the end,
   * as soon as the exchange is seen, and shortly before its last known time.
   */
  opening: { by: 'restart', moments: [1000, 'exchange', 'before'] },
};
/** Every Mac that puts the next version in the place of an installed one. */
export const UPGRADES = [
  ...Object.keys(OLDER),
  RELEASE.version,
  ...DELETED.ways.map((way) => `${DELETED.from}-${way}`),
];
/** The jobs that have to be green before there is a receipt. */
export const CHECKS = [
  'admit',
  'approve',
  'build',
  'confirm',
  'sign',
  'permit',
  'upgrade',
  'idle',
];

/** Fails unless every one of these jobs passed. */
export function assertPassed(results) {
  const said = JSON.parse(results ?? '{}');
  for (const name of CHECKS)
    assert.equal(said[name], 'success', `${name} did not pass`);
}

const SHA = /^[a-f0-9]{40}$/u;
const VERSION = /^[1-9]\d{0,3}(?:\.(?:0|[1-9]\d?)){2}$/u;

/** 10102 for 1.1.2. A version that people have already is refused. */
export function buildFor(version) {
  assert.match(version ?? '', VERSION, 'A version such as 1.1.1 is required');
  const [major, minor, patch] = version.split('.').map(Number);
  const build = String(major * 10_000 + minor * 100 + patch);
  for (const older of Object.values(OLDER))
    assert.ok(
      Number(build) > Number(older.build),
      'People already have this version, or a newer one'
    );
  return build;
}

/** Every publishing step has to call this with what it is about to publish. */
export function assertPublishable(version, build) {
  assert.ok(
    version !== SUCCESSOR.version && String(build) !== SUCCESSOR.build,
    'This number is for a private check and never public'
  );
  assert.equal(version, RELEASE.version, 'Another version was approved');
  assert.equal(String(build), RELEASE.build, 'Another build was approved');
}

/**
 * The request of this run, checked again by every script that uses it. With
 * RELEASE_PART `successor` it has the private number, and else the same.
 */
export function requestFrom(env) {
  const request = {
    channel: env.RELEASE_CHANNEL,
    tools: env.RELEASE_EXPECTED_SHA,
    source: env.RELEASE_SOURCE_SHA,
    version: env.RELEASE_VERSION,
    build: env.RELEASE_BUILD,
    approval: env.RELEASE_APPROVAL_ID,
    claim: env.RELEASE_CLAIM_ID,
  };
  assert.equal(request.channel, 'stable', 'This is not a Stable release');
  assert.match(request.tools ?? '', SHA, 'The commit of the tools is no SHA');
  assert.match(request.source ?? '', SHA, 'The commit of the app is no SHA');
  assertPublishable(request.version, request.build);
  assert.equal(request.build, buildFor(request.version), 'Another build');
  for (const name of ['approval', 'claim'])
    assert.ok(request[name], `The ${name} is missing`);
  const part = env.RELEASE_PART;
  assert.ok(['release', 'successor'].includes(part), 'Which part is this?');
  return part === 'successor' ? { ...request, ...SUCCESSOR } : request;
}

/** The version that a check of the update starts with, and its `way` if it has one. */
export function olderFrom(env) {
  const given = env.UPDATE_FROM;
  const way = DELETED.ways.find((one) => given === `${DELETED.from}-${one}`);
  const version = way ? DELETED.from : given;
  if (version === RELEASE.version)
    return {
      ...RELEASE,
      isRelease: true,
      isNative: true,
      byHand: false,
      list: LISTS.release,
    };
  assert.ok(Object.hasOwn(OLDER, version ?? ''), 'Unknown older version');
  const older = { isNative: false, ...OLDER[version], isRelease: false };
  return {
    ...older,
    ...(way && { way }),
    list: older.isNative ? LISTS.release : LISTS.older,
  };
}
