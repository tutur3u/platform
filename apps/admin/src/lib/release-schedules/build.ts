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
  runUrl,
  type WorkflowRun,
  type WorkflowSwitch,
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
  states: Reading<ReadonlyMap<string, WorkflowSwitch>> | null;
  runs: ReadonlyMap<string, Reading<WorkflowRun[]> | null>;
  follow: Reading<FollowState> | null;
  /** Each lane with its own provider evidence; a lane without any is absent. */
  lanes:
    | (Reading<ReadonlyMap<string, Reading<TimelineLane>>> & {
        full: boolean;
        /** Whether the publish runs were read in full. */
        runs: boolean;
      })
    | null;
  live: ReadonlyMap<LiveAddress, Reading<LiveVersion> | null>;
  npm: ReadonlyMap<string, Reading<string> | null>;
}

/** GitHub starts timers late and the release clock fills in after minutes. */
export const MISSED_AFTER_MS = 45 * 60_000;
/** A timer with several starts a day that still runs, only behind. */
export const LATE_WITHIN_MS = 12 * 60 * 60_000;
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
  runUrl(
    Number(
      /^https:\/\/github\.com\/tutur3u\/platform\/actions\/runs\/(\d{1,15})(?:[/?#]|$)/.exec(
        url ?? ''
      )?.[1]
    )
  );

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
    // An old value may be shown, but nothing is planned or confirmed from it.
    if (reading.failed) missing = true;
    return reading.value;
  };

  const states =
    entry.timer || (entry.workflow && entry.start === 'hand')
      ? need(data.states)
      : null;
  const switchOf = (file: string | null) =>
    file && states ? (states.get(file) ?? null) : null;

  let last: ReleaseAttempt | null = null;
  let live: ReleaseLive | null = null;
  let scheduledSkips = false;
  let timerStartedAt: number | null = null;
  let otherwise = false;
  if (entry.lane) {
    // The lane's own time counts; another Worker's age says nothing here.
    const reading = data.lanes?.value.get(entry.lane);
    if (!data.lanes) missing = true;
    const lane = reading ? need(reading) : null;
    if (reading && lane) {
      last = laneAttempt(lane);
      live = laneLive(lane, reading.at);
    } else if (data.lanes && (!data.lanes.full || entry.start === 'timer'))
      missing = true;
    if (data.lanes && !data.lanes.runs) missing = true;
  } else if (entry.workflow) {
    const runs = need(data.runs.get(entry.workflow));
    const { runs: wanted } = entry;
    const mine =
      runs?.filter((run) => !wanted || run.matches.includes(wanted)) ?? [];
    scheduledSkips = mine[0]?.outcome === 'skipped' && mine[0].scheduled;
    const starts = mine.flatMap((run) => (run.scheduled ? run.createdAt : []));
    timerStartedAt = starts.length ? Math.max(...starts) : null;
    const attempt = mine.find((run) => run.outcome !== 'skipped') ?? mine[0];
    otherwise = entry.start === 'timer' && attempt?.scheduled === false;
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
      if (publisherOff()) {
        status = 'off';
        reasons.add('publisher_off');
      } else status = 'by_hand';
      break;
    case 'timer': {
      const timer = switchOf(entry.timer);
      const follow = entry.follow ? need(data.follow) : null;
      const app = entry.follow ? follow?.apps.get(entry.follow) : undefined;
      if (entry.follow) {
        reasons.add('shared_timer');
        if (!app) missing = true;
        // Apps that share a publish job have their failures only here.
        if (app?.attempt && app.attempt.at > (last?.at ?? 0))
          last = app.attempt;
      }
      if (entry.workflow && !switchOf(entry.workflow)) missing = true;
      const blocks: [boolean | undefined, ReleaseScheduleReason][] = [
        [follow ? !follow.enabled : false, 'driver_off'],
        [follow?.stopped, 'driver_stopped'],
        [app?.held, 'app_held'],
        [app?.stopped, 'app_stopped'],
        [app?.differs, 'live_differs'],
      ];
      const blocked = blocks.filter(([yes]) => yes).map(([, reason]) => reason);
      for (const reason of blocked) reasons.add(reason);
      if (timer && timer !== 'on') {
        status = 'off';
        reasons.add(
          timer === 'by_hand'
            ? 'timer_off_by_hand'
            : timer === 'inactive'
              ? 'timer_off_inactive'
              : 'timer_off'
        );
      } else if (!timer || !entry.cron) {
        status = 'unknown';
      } else {
        // The newest start that has had its grace time.
        const due = slot(entry.cron, now - MISSED_AFTER_MS, 'prev');
        const next = slot(entry.cron, now, 'next');
        // One web timer picks one app an hour, so an app without a run did
        // not miss anything. Other timers are judged by their own starts: a
        // run by hand or by the release clock says nothing about the timer.
        const own = !entry.follow;
        const quiet = own && (timerStartedAt ?? 0) < due;
        const all = entry.workflow
          ? data.runs.get(entry.workflow)?.value
          : null;
        // The list is too short to say when the timer last ran.
        if (quiet && timerStartedAt === null && (all?.at(-1)?.at ?? 0) > due)
          missing = true;
        const behind =
          own &&
          timerStartedAt !== null &&
          (quiet
            ? now - timerStartedAt < LATE_WITHIN_MS &&
              next - due < LATE_WITHIN_MS
            : timerStartedAt - slot(entry.cron, timerStartedAt + 1000, 'prev') >
              MISSED_AFTER_MS);
        nextAt = blocked.length || missing ? null : next;
        if (publisherOff()) {
          status = 'off';
          nextAt = null;
          reasons.add('publisher_off');
        } else if (blocked.length) status = 'blocked';
        else if (missing) status = 'unknown';
        else if (last?.outcome === 'running') status = 'running';
        else if (scheduledSkips) {
          status = 'skipped';
          reasons.add('start_skipped');
        } else {
          if (behind) reasons.add('start_late');
          else if (quiet) reasons.add('start_missed');
          // The job of this window ran and ended well, only not by the timer.
          // GitHub does not say whether a person or the release clock did it.
          if (
            (quiet || behind) &&
            otherwise &&
            last?.outcome === 'succeeded' &&
            last.at >= due
          )
            status = 'started_otherwise';
          else if (quiet && !behind) status = 'missed';
          else if (last?.outcome === 'failed') status = 'failed';
          else if (behind) status = 'late';
          // The timer runs, but a hold could still stop the release itself.
          else if (reasons.has('hold_unreadable')) status = 'unknown';
          else status = 'on_schedule';
        }
      }
      break;
    }
  }
  if (otherwise) reasons.add('started_otherwise');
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
    timerStartedAt,
    live,
    packages,
    evidenceUrl: entry.evidence
      ? workflowUrl(entry.evidence)
      : entry.live && isLiveAddress(entry.live)
        ? LIVE_ADDRESSES[entry.live]
        : null,
    checkedAt,
    stale:
      used.some((reading) => reading.failed) ||
      (checkedAt !== null && now - checkedAt > STALE_AFTER_MS),
  };

  function publisherOff() {
    const publisher = switchOf(entry.workflow);
    return publisher !== null && publisher !== 'on';
  }
}

const RANK: Record<ReleaseScheduleStatus, number> = {
  failed: 0,
  missed: 1,
  late: 2,
  blocked: 3,
  skipped: 4,
  running: 5,
  started_otherwise: 6,
  on_schedule: 7,
  unknown: 8,
  off: 9,
  by_hand: 10,
  not_released: 11,
};

/** Rows with a timer come before those without; bare unknowns come last. */
const rankOf = (row: ReleaseScheduleRow) =>
  (row.cron ? 0 : 20) +
  (row.status === 'unknown' && !row.cron ? 12 : RANK[row.status]);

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
        lanes.state === 'ok' && !(data.lanes?.full && data.lanes.runs)
          ? { ...lanes, state: 'partial' }
          : lanes,
      versions: sourceState([...data.live.values(), ...data.npm.values()], now),
      clock: { state: 'unreadable', checkedAt: null },
    },
    rows,
  };
}
