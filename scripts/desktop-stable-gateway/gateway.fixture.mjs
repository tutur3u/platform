// A gateway for Stable with a bucket in memory, a Nightly that people had for long
// enough, and a clock of its own. Nothing here reaches a network.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import {
  memoryBucket,
  sha256,
} from '../desktop-nightly-gateway/bucket.fixture.mjs';
import { connect } from '../desktop-nightly-gateway/connect.mjs';
import desktopWorker from '../lumen-packs/desktop.worker.mjs';
import {
  ask,
  confirmOffer,
  publish,
  record,
  SIGNED,
  state,
  stop,
  withdraw,
} from './client.mjs';
import { APP, importOnce, LISTS, STATE } from './publication.mjs';
import { gateway } from './worker.mjs';

export const ORIGIN =
  'https://tuturuuu-desktop-stable-publish.example.workers.dev';
export const source = 'a'.repeat(40);
export const HOUR = 3_600_000;
export const NOW = Date.parse('2027-03-10T03:00:00.000Z');
export const NIGHTLY = '1.1.27030701';
/** Another commit that people had for as long. */
export const OTHER = { nightly: '1.1.27030601', source: 'b'.repeat(40) };

const about = (bytes) => ({ size: bytes.length, sha256: sha256(bytes) });
const PUBLIC = 'https://tuturuuu.com/desktop/download/';

/** What the website and the apps had before this gateway, as it is written there. */
export function liveLists(version = '1.1.2') {
  const build = 10_100 + Number(version.split('.')[2]);
  const published = '2027-01-04T05:00:00.000Z';
  const file = (name) => ({ name, size: 9, sha256: 'd'.repeat(64) });
  const files = { image: file(SIGNED.dmg), zip: file(SIGNED.zip) };
  const updateTo = {
    ...{ version, pub_date: published, name: version, notes: '' },
    url: `${PUBLIC}${version}/${SIGNED.zip}`,
    ...{ sha256: files.zip.sha256, size: 9 },
  };
  const feed = { currentRelease: version, releases: [{ version, updateTo }] };
  return {
    feed: `${JSON.stringify(feed, null, 2)}\n`,
    latest: JSON.stringify({
      ...{ version, build, published, name: 'Tuturuuu', app: APP },
      ...{ processor: 'arm64', macos: '13.0', files },
    }),
  };
}

export function signedRelease(version, change = {}) {
  const files = {
    zip: Buffer.from(`zip of ${version}, longer than one part`),
    dmg: Buffer.from(`dmg of ${version}`),
  };
  const made = {
    ...{ schema: 1, app: APP, kind: 'weekly', version },
    ...{ build: 10_100 + Number(version.split('.')[2]), source },
    ...{ nightly: NIGHTLY, macos: '13.0' },
    ...{ zip: about(files.zip), dmg: about(files.dmg) },
    ...change,
  };
  return { version, files, made };
}

export async function setup({
  place = 'stable',
  imported = true,
  older = [],
} = {}) {
  const memory = memoryBucket();
  const world = {
    ...memory,
    now: NOW,
    action: 'publish',
    event: 'workflow_dispatch',
    run: '20',
    logs: [],
    rule: { enabled: true, stop: false, blocked: [] },
    /** What the gateway says about the tools of a signing run. */
    tools: async () => {},
    history: {
      ...{ schema: 1, app: `${APP}.nightly`, complete: true, blocked: [] },
      releases: [
        {
          ...{ version: NIGHTLY, build: 27030701, source },
          published: new Date(NOW - 72 * HOUR).toISOString(),
        },
        {
          ...{ version: OTHER.nightly, build: 27030601, source: OTHER.source },
          published: new Date(NOW - 96 * HOUR).toISOString(),
        },
      ],
    },
  };
  const live = liveLists();
  // The files of what people had before. Their lists name nine bytes each.
  for (const version of ['1.1.1', '1.1.2'])
    for (const name of Object.values(SIGNED))
      memory.store(`fixed/${version}/${name}`, Buffer.alloc(9, version));
  memory.store(LISTS.feed, Buffer.from(live.feed));
  memory.store(LISTS.latest, Buffer.from(live.latest));
  const clock = { now: () => world.now };
  if (imported)
    await importOnce(
      { bucket: memory.bucket, run: 'by-hand', ...clock },
      { withdrawn: [], older }
    );
  const answer = (name) => async () => {
    if (world[name] instanceof Error) throw world[name];
    return structuredClone(world[name]);
  };
  const worker = gateway({
    ...{ bucket: memory.bucket, place, ...clock, partSize: 8 },
    ...{ readRule: answer('rule'), readNightly: answer('history') },
    assertTools: (signed) => world.tools(signed),
    digestOf: async (stream) => sha256(await buffer(stream)),
    log: (line) => world.logs.push(line),
    async identify(authorization) {
      assert.equal(authorization, 'Bearer token');
      const { action, run, event } = world;
      return { action, run, event, tools: 'c'.repeat(40), claims: {} };
    },
  });
  world.send = async (url, options) => {
    const body = options.body && Buffer.from(options.body);
    const headers = {
      ...options.headers,
      ...(body && { 'content-length': String(body.length) }),
    };
    return worker.fetch(new Request(url, { ...options, body, headers }));
  };
  world.call = connect({
    origin: ORIGIN,
    token: async () => 'token',
    send: (...request) => world.send(...request),
    wait: 0,
  });
  world.ask = (method, path, body, headers) =>
    world.send(ORIGIN + path, {
      method,
      body: body && !Buffer.isBuffer(body) ? JSON.stringify(body) : body,
      headers: { authorization: 'Bearer token', ...headers },
    });
  const as = async (change, work) => {
    const before = Object.fromEntries(
      Object.keys(change).map((name) => [name, world[name]])
    );
    Object.assign(world, change);
    try {
      return await work();
    } finally {
      Object.assign(world, before);
    }
  };
  world.as = as;
  world.record = ({ made }, change = {}) =>
    as({ action: 'record', event: 'schedule', run: '10', ...change }, () =>
      record(world.call, made)
    );
  world.publish = ({ version, files }, wanted = {}) =>
    inFolder(files, (folder) =>
      publish(
        world.call,
        version,
        folder,
        { signing_run: '10', clock: true, ...wanted },
        async () => {}
      )
    );
  world.askFor = ({ version }, wanted = {}) =>
    ask(world.call, version, { signing_run: '10', clock: true, ...wanted });
  world.confirm = ({ version }) => confirmOffer(world.call, version);
  /** All that a good run does, until an installed app has updated itself. */
  world.release = async (release) => {
    await world.record(release);
    const done = await world.publish(release);
    await world.confirm(release);
    return done;
  };
  world.endAll = () => as({ action: 'withdraw' }, () => stop(world.call));
  /** What the timer of the Worker does. */
  world.timer = () => worker.scheduled();
  world.withdraw = (version) =>
    as({ action: 'withdraw' }, () => withdraw(world.call, version));
  world.state = () => state(world.call);
  world.publication = () => JSON.parse(memory.objects.get(STATE).bytes);
  /** The version that installed apps and the website get, from the public Worker. */
  world.shown = async () => {
    const read = (path) =>
      desktopWorker
        .fetch(new Request(PUBLIC + path), { DESKTOP: memory.bucket })
        .then((response) => response.json());
    return [
      (await read('native/releases.json')).currentRelease,
      (await read('latest.json')).version,
    ];
  };
  /** All that stands where people get files from, apart from what was there. */
  world.fixed = () =>
    [...memory.objects.keys()]
      .filter((key) => /^fixed\/(?!1\.1\.[12]\/)/u.test(key))
      .sort();
  return world;
}

export async function inFolder(files, work) {
  const folder = await mkdtemp(join(tmpdir(), 'stable-gateway-'));
  try {
    for (const [kind, bytes] of Object.entries(files))
      await writeFile(join(folder, SIGNED[kind]), bytes);
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true });
  }
}
