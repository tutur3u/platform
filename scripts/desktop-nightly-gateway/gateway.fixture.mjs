// A gateway with a bucket in memory, a clock of its own and every way to fail that
// a run has. Nothing here reaches a network.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import publicWorker from '../lumen-packs/nightly.worker.mjs';
import { memoryBucket, sha256 } from './bucket.fixture.mjs';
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
import { connect } from './connect.mjs';
import { APP, importOnce } from './publication.mjs';
import { gateway } from './worker.mjs';

export const ORIGIN =
  'https://tuturuuu-desktop-nightly-publish.example.workers.dev';
export const CURRENT = 'current/publication.json';
export const source = 'a'.repeat(40);
export const DAY = 86_400_000;
export const MORNING = Date.parse('2027-02-02T03:00:00.000Z');

const about = (bytes) => ({ size: bytes.length, sha256: sha256(bytes) });

/** What a signing run has made, and the record of it. */
export function signedBuild(build, change = {}) {
  const version = `1.1.${build}`;
  const files = {
    zip: Buffer.from(`zip of ${build}, longer than one part`),
    dmg: Buffer.from(`dmg of ${build}`),
  };
  const made = {
    schema: 1,
    app: APP,
    version,
    build: Number(build),
    source,
    macos: '13.0',
    zip: about(files.zip),
    dmg: about(files.dmg),
    news: {
      version,
      number: Number(build),
      at: '2027-02-02T01:00:00.000Z',
      changes: [{ id: 'faster', text: { en: 'Faster', vi: 'Nhanh hơn' } }],
    },
    ...change,
  };
  return { version, files, made };
}

export async function setup({
  place = 'nightly',
  imported = true,
  offersEnd = Infinity,
} = {}) {
  const memory = memoryBucket();
  const world = {
    ...memory,
    now: MORNING,
    stop: false,
    action: 'publish',
    run: '20',
    logs: [],
    /** What the gateway says about the tools of a signing run. */
    tools: async () => {},
    /** And about those of the run that checks and offers. */
    offering: async () => {},
  };
  if (imported) await importOnce(memory.bucket, { releases: [], blocked: [] });
  const worker = gateway({
    bucket: memory.bucket,
    place,
    now: () => world.now,
    stopped: async () => {
      if (world.stop instanceof Error) throw world.stop;
      return world.stop;
    },
    partSize: 8,
    assertTools: (signed) => world.tools(signed),
    assertOffering: (run) => world.offering(run),
    offersEnd,
    digestOf: async (stream) => sha256(await buffer(stream)),
    log: (line) => world.logs.push(line),
    async identify(authorization) {
      assert.equal(authorization, 'Bearer token');
      const { action, run } = world;
      return { action, run, tools: 'c'.repeat(40), claims: {} };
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
      headers: {
        authorization: 'Bearer token',
        'x-signing-run': '10',
        'x-clock': 'false',
        ...headers,
      },
    });
  /** What people and installed apps get from the Worker for downloads. */
  world.shown = (path) =>
    publicWorker.fetch(
      new Request(`https://tuturuuu.com/desktop/nightly/${path}`),
      { NIGHTLY: memory.bucket }
    );
  world.as = async (action, work) => {
    const before = world.action;
    world.action = action;
    try {
      return await work();
    } finally {
      world.action = before;
    }
  };
  /** The signing run has another number than the run that publishes. */
  world.record = ({ made }, run = '10') =>
    world.as('record', async () => {
      const before = world.run;
      world.run = run;
      try {
        return await record(world.call, made);
      } finally {
        world.run = before;
      }
    });
  world.publish = ({ version, files }, wanted = {}) =>
    inFolder(files, (folder) =>
      publish(
        world.call,
        version,
        folder,
        { signing_run: '10', clock: false, ...wanted },
        async () => assert.equal(world.stop, false, 'stopped before')
      )
    );
  world.askFor = ({ version }, wanted = {}) =>
    ask(world.call, version, { signing_run: '10', clock: false, ...wanted });
  world.confirm = ({ version }) => confirmOffer(world.call, version);
  /** All that a good run does, until an installed app has updated itself. */
  world.release = async (build, wanted) => {
    await world.record(build);
    const done = await world.publish(build, wanted);
    await world.confirm(build);
    return done;
  };
  world.endAll = () => world.as('withdraw', () => stop(world.call));
  /** What the timer of the Worker does. */
  world.timer = () => worker.scheduled();
  world.withdraw = (version) =>
    world.as('withdraw', () => withdraw(world.call, version));
  world.state = () => state(world.call);
  world.publication = () => JSON.parse(memory.objects.get(CURRENT).bytes);
  /** All that stands where people get files from. */
  world.fixed = () =>
    [...memory.objects.keys()].filter((key) => key.startsWith('fixed/')).sort();
  return world;
}

export async function inFolder(files, work) {
  const folder = await mkdtemp(join(tmpdir(), 'nightly-gateway-'));
  try {
    for (const [kind, bytes] of Object.entries(files))
      await writeFile(join(folder, SIGNED[kind]), bytes);
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true });
  }
}
