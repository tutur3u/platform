import 'server-only';
import type {
  DeploymentFeed,
  ReleaseSchedules,
} from '@tuturuuu/internal-api/infrastructure';
import { mapLimit } from '../deployments-feed/feed';
import { getPassiveDeploymentFeed } from '../deployments-feed/feed.server';
import { timelineLanes } from '../deployments-feed/timeline';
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

function lanesOf(feed: DeploymentFeed | null, now: number): Readings['lanes'] {
  if (!feed) return null;
  // The coordinator is left out on purpose, so Cloudflare decides.
  const { cloudflare } = feed.sources;
  if (cloudflare !== 'ok' && cloudflare !== 'partial') return null;
  return {
    value: new Map(timelineLanes(feed, now).map((lane) => [lane.app, lane])),
    at: Date.parse(feed.generatedAt),
    failed: false,
    full: cloudflare === 'ok',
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
      github ? readings.read(`runs:${file}`, () => readers.runs(file, patternsOf(file))) : none()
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
