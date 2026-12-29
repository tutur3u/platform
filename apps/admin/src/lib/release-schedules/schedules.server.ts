import 'server-only';
import type { ReleaseSchedules } from '@tuturuuu/internal-api/infrastructure';
import { mapLimit } from '../deployments-feed/feed';
import { getPassiveDeploymentFeed } from '../deployments-feed/feed.server';
import { timelineLanes } from '../deployments-feed/timeline';
import { laneOf } from '../deployments-feed/timeline-status';
import {
  createCoordinatorClient,
  readCoordinatorConfig,
} from '../infrastructure/deploy-coordinator';
import { buildReleaseSchedules, type Inventory, type Readings } from './build';
import inventoryJson from './inventory.json';
import { createReadings, type Reading } from './reading';
import { createReaders, isLiveAddress, parseFollow } from './sources';

const inventory = inventoryJson as Inventory;
const CONCURRENCY = 6;
/**
 * Public facts only, shared by every viewer of an isolate: about ten GitHub
 * and twenty public reads every two minutes while somebody has the page open.
 * The coordinator is asked for each request; Cloudflare reads go through the
 * deployment feed's own budgeted cache.
 */
const readings = createReadings({ ttlMs: 120_000, backoffMs: 60_000 });

const token = () =>
  process.env.DEPLOYMENTS_GITHUB_READ_TOKEN?.trim() ||
  process.env.GITHUB_TOKEN?.trim() ||
  null;

const patternsOf = (file: string) => [
  ...new Set(
    inventory.rows.flatMap((row) =>
      row.workflow === file && row.runs ? [row.runs] : []
    )
  ),
];

async function readAll<K extends string, T>(
  keys: readonly K[],
  read: (key: K) => Promise<Reading<T> | null>
) {
  return new Map(
    await mapLimit(
      keys,
      CONCURRENCY,
      async (key): Promise<[K, Reading<T> | null]> => [key, await read(key)]
    )
  );
}

type Passive = Awaited<ReturnType<typeof getPassiveDeploymentFeed>>;

/**
 * Lanes with the age and state of their own Worker reads. The feed's time says
 * only when it was put together, and a lane known from GitHub alone says
 * nothing about what is live, so it is left out.
 */
function lanesOf(passive: Passive | null, now: number): Readings['lanes'] {
  if (!passive) return null;
  const { feed, evidence, runsRead } = passive;
  const { cloudflare } = feed.sources;
  if (cloudflare !== 'ok' && cloudflare !== 'partial') return null;
  const reads = new Map<string, { at: number; failed: boolean }>();
  for (const row of feed.rows) {
    const script = row.receipts.cloudflareScript;
    if (!script || row.environment !== 'production') continue;
    const read = evidence.get(script) ?? { at: 0, failed: true };
    const { app } = laneOf(row.app);
    const known = reads.get(app) ?? read;
    reads.set(app, {
      at: Math.min(known.at, read.at),
      failed: known.failed || read.failed,
    });
  }
  const lanes = new Map(
    timelineLanes(feed, now).flatMap((lane) => {
      const read = reads.get(lane.app);
      return read ? [[lane.app, { value: lane, ...read }] as const] : [];
    })
  );
  const used = [...lanes.values()];
  return {
    value: lanes,
    at: used.length ? Math.min(...used.map((read) => read.at)) : now,
    failed: false,
    full: cloudflare === 'ok' && !used.some((read) => read.failed),
    runs: runsRead,
  };
}

/** Call only after authorization. `actor` names the viewer to the coordinator. */
export async function getReleaseSchedules(
  actor: string
): Promise<ReleaseSchedules> {
  const github = token();
  const readers = createReaders({ fetcher: fetch, token: github });
  const config = readCoordinatorConfig();
  const files = [
    ...new Set(
      inventory.rows.flatMap((row) =>
        row.workflow && !row.lane ? [row.workflow] : []
      )
    ),
  ];
  const addresses = [
    ...new Set(
      inventory.rows.flatMap((row) =>
        row.live && isLiveAddress(row.live) ? [row.live] : []
      )
    ),
  ];
  const none = () => Promise.resolve(null);
  const [states, runs, follow, feed, live, npm] = await Promise.all([
    github ? readings.read('states', () => readers.workflowStates()) : none(),
    // Without a token this makes no GitHub API reads, like the feed.
    readAll(files, (file) =>
      github
        ? readings.read(`runs:${file}`, () =>
            readers.runs(file, patternsOf(file))
          )
        : none()
    ),
    config
      ? createCoordinatorClient(config, actor)
          .mainFollowStatus()
          .then(parseFollow)
          .then((value) => value && { value, at: Date.now(), failed: false })
          .catch(() => null)
      : none(),
    getPassiveDeploymentFeed(actor).catch(() => null),
    readAll(addresses, (address) =>
      readings.read(`live:${address}`, () => readers.live(address))
    ),
    readAll(
      inventory.packages.map(({ name }) => name),
      (name) => readings.read(`npm:${name}`, () => readers.npm(name))
    ),
  ]);
  const now = Date.now();
  return buildReleaseSchedules(
    inventory,
    { states, runs, follow, lanes: lanesOf(feed, now), live, npm },
    now
  );
}

/** Test hook: forget every reading. */
export const resetReleaseSchedules = () => readings.clear();
