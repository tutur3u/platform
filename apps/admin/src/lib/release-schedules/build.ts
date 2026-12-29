/**
 * Turns the inventory and the readings into rows. Pure. A row says "unknown"
 * whenever a reading it depends on is missing; it never guesses from a job
 * that succeeded what people can get.
 */
import type {
  ReleaseAttempt,
  ReleaseChannel,
  ReleaseLive,
  ReleasePlatform,
  ReleaseScheduleReason,
  ReleaseScheduleRow,
  ReleaseSchedules,
  ReleaseScheduleSourceState,
  ReleaseScheduleStatus,
  TimelineAppState,
  TimelineLane,
} from '@tuturuuu/internal-api/infrastructure';
import parser from 'cron-parser';
import type { Reading } from './reading';
import {
  type FollowState,
  isLiveAddress,
  LIVE_ADDRESSES,
  type LiveAddress,
  type LiveVersion,
  type WorkflowRun,
  workflowUrl,
} from './sources';

export interface InventoryRow {
  id: string;
  app: string;
  channel: ReleaseChannel;
  platform: ReleasePlatform | null;
  /** Who starts it: `clock` is the release clock on the team's machines. */
  start: 'timer' | 'clock' | 'hand' | 'off' | 'none' | 'unknown';
  cron: string | null;
  timer: string | null;
  workflow: string | null;
  evidence: string | null;
  /** Which runs of the workflow belong to this row. */
  runs: string | null;
  /** The app's lane in the deployment feed. */
  lane: string | null;
  /** The app in the web release driver. */
  follow: string | null;
  live: string | null;
  note: ReleaseScheduleReason | null;
}
export interface Inventory {
  rows: InventoryRow[];
  packages: { name: string }[];
}

export interface Readings {
  states: Reading<ReadonlyMap<string, boolean>> | null;
  runs: ReadonlyMap<string, Reading<WorkflowRun[]> | null>;
  follow: Reading<FollowState> | null;
  lanes:
    | (Reading<ReadonlyMap<string, TimelineLane>> & { full: boolean })
    | null;
  live: ReadonlyMap<LiveAddress, Reading<LiveVersion> | null>;
  npm: ReadonlyMap<string, Reading<string> | null>;
}

/** GitHub starts timers late and the release clock fills in after minutes. */
export const MISSED_AFTER_MS = 45 * 60_000;
export const STALE_AFTER_MS = 10 * 60_000;

const slot = (cron: string, now: number, direction: 'next' | 'prev') =>
  parser
    .parse(cron, { currentDate: new Date(now), tz: 'UTC' })
    [direction]()
    .getTime();

const LANE_OUTCOME: Record<TimelineAppState, ReleaseAttempt['outcome']> = {
  live: 'succeeded',
  deployed: 'succeeded',
  promoting: 'running',
  building: 'running',
  queued: 'running',
  waiting: 'running',
  failed: 'failed',
  skipped: 'skipped',
};

const githubRun = (url: string | null) =>
  url &&
  /^https:\/\/github\.com\/tutur3u\/platform\/actions\/runs\/\d+/.test(url)
    ? url
    : null;

/** The newest thing that happened in a lane, as an attempt. */
function laneAttempt(lane: TimelineLane): ReleaseAttempt | null {
  const newest = [lane.live, lane.inFlight, lane.waiting, lane.failed]
    .flatMap((deploy) => {
      const at = deploy?.status.triggeredAt ?? deploy?.status.startedAt ?? null;
      return deploy && at !== null ? [{ deploy, at }] : [];
    })
    .sort((a, b) => b.at - a.at)[0];
  return newest
    ? {
        at: newest.at,
        outcome: LANE_OUTCOME[newest.deploy.status.state],
        url: githubRun(newest.deploy.status.logsUrl),
      }
    : null;
}

/** Only a provider readback at 100% counts as live. */
const laneLive = (lane: TimelineLane, checkedAt: number): ReleaseLive | null =>
  lane.live?.status.state === 'live'
    ? {
        version: null,
        sha: lane.live.sha,
        publishedAt: lane.live.status.liveAt,
        checkedAt,
      }
    : null;

function buildRow(
  entry: InventoryRow,
  inventory: Inventory,
  data: Readings,
  now: number
): ReleaseScheduleRow {
  const reasons = new Set<ReleaseScheduleReason>();
  if (entry.note) reasons.add(entry.note);
  // Every reading this row depends on; a missing one makes it unknown.
  const used: { at: number; failed: boolean }[] = [];
  let missing = false;
  const need = <T>(reading: Reading<T> | null | undefined): T | null => {
    if (!reading) {
      missing = true;
      return null;
    }
    used.push(reading);
    return reading.value;
  };

  const states =
    entry.timer || (entry.workflow && entry.start === 'hand')
      ? need(data.states)
      : null;
  const on = (file: string | null) =>
    file && states ? (states.get(file) ?? null) : null;

  let last: ReleaseAttempt | null = null;
  let live: ReleaseLive | null = null;
  let scheduledSkips = false;
  if (entry.lane) {
    const lanes = need(data.lanes);
    const lane = lanes?.get(entry.lane);
    if (lane && data.lanes) {
      last = laneAttempt(lane);
      live = laneLive(lane, data.lanes.at);
    }
  } else if (entry.workflow) {
    const runs = need(data.runs.get(entry.workflow));
    const wanted = entry.runs ? new RegExp(entry.runs) : null;
    const mine = runs?.filter((run) => !wanted || wanted.test(run.title)) ?? [];
    scheduledSkips = mine[0]?.outcome === 'skipped' && mine[0].scheduled;
    const attempt = mine.find((run) => run.outcome !== 'skipped') ?? mine[0];
    if (attempt)
      last = { at: attempt.at, outcome: attempt.outcome, url: attempt.url };
  }
  if (entry.live && isLiveAddress(entry.live)) {
    const reading = data.live.get(entry.live) ?? null;
    if (reading) {
      used.push(reading);
      live = { ...reading.value, checkedAt: reading.at };
    }
  }
  const packages =
    entry.live === 'npm'
      ? inventory.packages.map(({ name }) => {
          const reading = data.npm.get(name) ?? null;
          if (reading) used.push(reading);
          return { name, version: reading?.value ?? null };
        })
      : [];

  let status: ReleaseScheduleStatus;
  let nextAt: number | null = null;
  switch (entry.start) {
    case 'none':
      status = 'not_released';
      break;
    case 'off':
      status = 'off';
      reasons.add('channel_off');
      break;
    case 'unknown':
      status = 'unknown';
      break;
    case 'clock':
      status = 'unknown';
      reasons.add('own_clock');
      break;
    case 'hand':
      if (on(entry.workflow) === false) {
        status = 'off';
        reasons.add('publisher_off');
      } else status = 'by_hand';
      break;
    case 'timer': {
      const timerOn = on(entry.timer);
      const follow = entry.follow ? need(data.follow) : null;
      const app = entry.follow ? follow?.apps.get(entry.follow) : undefined;
      const blocks: [boolean | undefined, ReleaseScheduleReason][] = [
        [follow ? !follow.enabled : false, 'driver_off'],
        [follow?.stopped, 'driver_stopped'],
        [app?.held, 'app_held'],
        [app?.stopped, 'app_stopped'],
        [app?.differs, 'live_differs'],
      ];
      const blocked = blocks.filter(([yes]) => yes).map(([, reason]) => reason);
      for (const reason of blocked) reasons.add(reason);
      if (timerOn === false) {
        status = 'off';
        reasons.add('timer_off');
      } else if (timerOn === null || !entry.cron) {
        status = 'unknown';
      } else {
        // The newest start that has had its grace time.
        const due = slot(entry.cron, now - MISSED_AFTER_MS, 'prev');
        nextAt = blocked.length ? null : slot(entry.cron, now, 'next');
        // One web timer picks one app an hour, so an app without a run did
        // not miss anything.
        const missed = !entry.follow && (last?.at ?? 0) < due;
        if (publisherOff()) {
          status = 'off';
          nextAt = null;
          reasons.add('publisher_off');
        } else if (blocked.length) status = 'blocked';
        else if (last?.outcome === 'running') status = 'running';
        else if (missing) status = 'unknown';
        else if (scheduledSkips) {
          status = 'skipped';
          reasons.add('start_skipped');
        } else if (missed) {
          status = 'missed';
          reasons.add('start_missed');
        } else if (last?.outcome === 'failed') status = 'failed';
        else status = 'on_schedule';
      }
      break;
    }
  }
  if (last?.outcome === 'failed') reasons.add('last_attempt_failed');
  if (missing) reasons.add('source_unavailable');
  // The job ended well, yet people still have the version from before it.
  if (
    last?.outcome === 'succeeded' &&
    live?.publishedAt != null &&
    live.publishedAt < last.at
  )
    reasons.add('not_live_yet');

  const checkedAt = used.length
    ? Math.min(...used.map((reading) => reading.at))
    : null;
  return {
    id: entry.id,
    app: entry.app,
    channel: entry.channel,
    platform: entry.platform,
    status,
    reasons: [...reasons],
    cron: entry.cron,
    nextAt,
    last,
    live,
    packages,
    evidenceUrl: entry.evidence
      ? workflowUrl(entry.evidence)
      : entry.live && isLiveAddress(entry.live)
        ? LIVE_ADDRESSES[entry.live]
        : null,
    checkedAt,
    stale: checkedAt !== null && now - checkedAt > STALE_AFTER_MS,
  };

  function publisherOff() {
    return entry.workflow !== entry.timer && on(entry.workflow) === false;
  }
}

const RANK: Record<ReleaseScheduleStatus, number> = {
  failed: 0,
  missed: 1,
  blocked: 2,
  skipped: 3,
  running: 4,
  on_schedule: 5,
  unknown: 6,
  off: 7,
  by_hand: 8,
  not_released: 9,
};

/** Rows with a timer come before those without; bare unknowns come last. */
const rankOf = (row: ReleaseScheduleRow) =>
  (row.cron ? 0 : 10) +
  (row.status === 'unknown' && !row.cron ? 9 : RANK[row.status]);

function sourceState(
  readings: readonly ({ at: number; failed: boolean } | null)[],
  now: number
): { state: ReleaseScheduleSourceState; checkedAt: number | null } {
  const good = readings.filter((reading) => reading !== null);
  if (!good.length) return { state: 'unavailable', checkedAt: null };
  const checkedAt = Math.min(...good.map((reading) => reading.at));
  const state =
    good.length < readings.length
      ? 'partial'
      : good.some((reading) => reading.failed) ||
          now - checkedAt > STALE_AFTER_MS
        ? 'stale'
        : 'ok';
  return { state, checkedAt };
}

export function buildReleaseSchedules(
  inventory: Inventory,
  data: Readings,
  now: number
): ReleaseSchedules {
  const rows = inventory.rows
    .map((entry) => buildRow(entry, inventory, data, now))
    .sort(
      (a, b) =>
        (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity) ||
        rankOf(a) - rankOf(b) ||
        a.app.localeCompare(b.app) ||
        a.id.localeCompare(b.id)
    );
  const lanes = sourceState([data.lanes], now);
  return {
    generatedAt: now,
    sources: {
      github: sourceState([data.states, ...data.runs.values()], now),
      coordinator: sourceState([data.follow], now),
      deployments:
        lanes.state === 'ok' && !data.lanes?.full
          ? { ...lanes, state: 'partial' }
          : lanes,
      versions: sourceState([...data.live.values(), ...data.npm.values()], now),
      clock: { state: 'unreadable', checkedAt: null },
    },
    rows,
  };
}
