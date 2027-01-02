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
  type WebTimer,
  type WorkflowRun,
  type WorkflowSwitch,
  workflowUrl,
} from './sources';

/** A further workflow that releases the same thing. */
export interface FurtherRuns {
  workflow: string;
  runs: string;
  /** It hands out what another run built and signed earlier. */
  publishes: boolean;
  /** As in the row: without this step a run released nothing. */
  step?: string;
}

export interface InventoryRow {
  id: string;
  app: string;
  channel: ReleaseChannel;
  platform: ReleasePlatform | null;
  /**
   * Who starts it: `clock` is the release clock on the team's machines,
   * `unlisted` says that nothing in this repository releases it.
   */
  start: 'timer' | 'clock' | 'hand' | 'off' | 'none' | 'unlisted' | 'elsewhere';
  cron: string | null;
  timer: string | null;
  workflow: string | null;
  evidence: string | null;
  /** Which runs of the workflow belong to this row. */
  runs: string | null;
  also?: FurtherRuns[];
  /**
   * The step that hands the release out; without it a run released nothing. In
   * a web row, the web timer's releasing job as "job:<name>".
   */
  step: string | null;
  /** The step that only runs started by the release clock have. */
  clockStep: string | null;
  /** A run held back says so in a step's name. */
  hold: boolean;
  /** The workflow is switched off between two releases on purpose. */
  offBetween: boolean;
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
  webTimer: Reading<WebTimer> | null;
  canarySchedule?: Reading<boolean>;
  runs: ReadonlyMap<
    string,
    Reading<{ patterns: readonly string[]; runs: WorkflowRun[] }>
  >;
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

/** How the status file calls the web timer's runs, whatever their title. */
const EVERY_RUN = '^';
/** GitHub starts timers late and the release clock fills in after minutes. */
export const MISSED_AFTER_MS = 45 * 60_000;
/** A timer with several starts a day that still runs, only behind. */
export const LATE_WITHIN_MS = 12 * 60 * 60_000;
export const STALE_AFTER_MS = 10 * 60_000;
/** Without a start for so long, the release clock is not called running. */
export const CLOCK_QUIET_MS = 24 * 60 * 60_000;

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

/** The newest run that did something, or the newest one at all. */
const attemptOf = (runs: readonly WorkflowRun[]) =>
  runs.find((run) => run.outcome !== 'skipped' && run.outcome !== 'nothing') ??
  runs[0];

/** A run that ended well released something only if its release step ran. */
function settled(runs: readonly WorkflowRun[], step: string | null) {
  if (!step) return [...runs];
  return runs.flatMap((run): WorkflowRun[] => {
    if (run.outcome !== 'succeeded') return [run];
    // Nobody looked at the steps of this older run, so it proves nothing.
    if (!run.steps) return [];
    return run.steps.includes(step) ? [run] : [{ ...run, outcome: 'nothing' }];
  });
}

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
  // Every reading this row depends on; a missing one makes it unknown.
  const used: { at: number; failed: boolean; freshMs?: number }[] = [];
  let missing = false;
  const miss = (reason: ReleaseScheduleReason) => {
    missing = true;
    reasons.add(reason);
  };
  const need = <T>(
    reading: Reading<T> | null | undefined,
    unread: ReleaseScheduleReason
  ): T | null => {
    if (!reading) {
      miss(unread);
      return null;
    }
    used.push(reading);
    // An old value may be shown, but nothing is planned or confirmed from it.
    if (reading.failed) miss(unread);
    return reading.value;
  };
  const canary = entry.id === 'desktop-canary-macos';
  const canarySchedule = canary
    ? need(data.canarySchedule, 'github_unread')
    : true;
  const showCadence =
    canarySchedule === true && !(canary && data.canarySchedule?.failed);
  if (entry.note && showCadence) reasons.add(entry.note);
  /** This row's runs of one workflow, newest first. */
  const runsOf = (file: string, wanted: string | null) => {
    const value = need(data.runs.get(file), 'github_unread');
    if (!value) return { all: [], mine: [] };
    // The file was written before anybody looked for these runs.
    if (wanted && !value.patterns.includes(wanted)) miss('github_unread');
    return {
      all: value.runs,
      mine: value.runs.filter((run) => !wanted || run.matches.includes(wanted)),
    };
  };

  const states =
    entry.timer || (entry.workflow && entry.start === 'hand')
      ? need(data.states, 'github_unread')
      : null;
  const switchOf = (file: string | null) =>
    file && states ? (states.get(file) ?? null) : null;

  let last: ReleaseAttempt | null = null;
  // The newest build; the public file carries the time of its signing.
  let built: ReleaseAttempt | null = null;
  let mine: WorkflowRun[] = [];
  let listed: WorkflowRun[] = [];
  let live: ReleaseLive | null = null;
  let scheduledSkips = false;
  let timerStartedAt: number | null = null;
  let otherwise = false;
  if (entry.lane) {
    // The lane's own time counts; another Worker's age says nothing here.
    const reading = data.lanes?.value.get(entry.lane);
    if (!data.lanes) miss('deployments_unread');
    const lane = reading ? need(reading, 'deployments_unread') : null;
    if (reading && lane) {
      last = laneAttempt(lane);
      live = laneLive(lane, reading.at);
    } else if (data.lanes && (!data.lanes.full || entry.start === 'timer'))
      miss('deployments_unread');
    // What is live and what the web driver did is known without these runs.
    if (data.lanes && !data.lanes.runs) reasons.add('runs_unread');
  } else if (entry.workflow) {
    const own = runsOf(entry.workflow, entry.runs);
    listed = own.all;
    mine = settled(own.mine, entry.step);
    scheduledSkips = mine[0]?.outcome === 'skipped' && mine[0].scheduled;
    const starts = mine.flatMap((run) => (run.scheduled ? run.createdAt : []));
    timerStartedAt = starts.length ? Math.max(...starts) : null;
    const newest = (list: WorkflowRun[]): ReleaseAttempt | null => {
      const found = attemptOf(list.sort((a, b) => b.at - a.at));
      return found
        ? { at: found.at, outcome: found.outcome, url: found.url }
        : null;
    };
    if (entry.also) {
      // Signing alone releases nothing, so it is no attempt to release.
      // A step that hands the release out makes the row's own runs releases.
      const builds = entry.step ? [] : [...mine];
      const publications = entry.step ? [...mine] : [];
      for (const { workflow, runs, publishes, step } of entry.also)
        (publishes ? publications : builds).push(
          ...settled(runsOf(workflow, runs).mine, step ?? null)
        );
      last = newest(publications);
      built = newest(builds);
    } else {
      last = newest([...mine]);
      otherwise =
        entry.start === 'timer' && attemptOf(mine)?.scheduled === false;
    }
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
  const held = mine[0]?.holdUntil ?? null;
  const holdUntil = held !== null && held > now ? held : null;
  // The runs are known only up to the time of their reading; a later start
  // cannot have been missed yet.
  const seenAt = Math.min(
    now,
    ...[entry.workflow, entry.follow ? entry.timer : null].flatMap(
      (file) => (file && data.runs.get(file)?.at) || []
    )
  );
  switch (entry.start) {
    case 'none':
      status = 'not_released';
      break;
    case 'off':
      status = 'off';
      reasons.add('channel_off');
      break;
    case 'unlisted':
      status = 'no_timer';
      break;
    case 'elsewhere':
      status = 'elsewhere';
      break;
    case 'clock': {
      // The clock can't be asked, but its runs have a step no other run has.
      const step = entry.clockStep;
      const run = mine.find(({ steps }) => step && steps?.includes(step));
      if (publisherOff()) {
        status = 'off';
        reasons.add('publisher_off');
      } else if (missing || !entry.cron) status = 'unknown';
      else if (!run || now - run.createdAt > CLOCK_QUIET_MS) {
        // Why the clock is quiet can't be seen from here.
        status = 'off';
        reasons.add('clock_quiet');
      } else {
        nextAt = slot(entry.cron, now, 'next');
        if (mine[0]?.outcome === 'running' || mine[0]?.outcome === 'waiting')
          status = 'running';
        else if (last?.outcome === 'failed') status = 'failed';
        else if (mine[0]?.outcome === 'nothing') {
          status = 'skipped';
          reasons.add('nothing_released');
        } else if (
          run.createdAt < slot(entry.cron, seenAt - MISSED_AFTER_MS, 'prev')
        ) {
          status = 'late';
          reasons.add('start_missed');
        } else status = confirmed();
      }
      break;
    }
    case 'hand':
      if (!entry.offBetween && publisherOff()) {
        status = 'off';
        reasons.add('publisher_off');
      } else status = 'by_hand';
      break;
    case 'timer': {
      if (canary && !showCadence) {
        status =
          canarySchedule === false && !data.canarySchedule?.failed
            ? 'off'
            : 'unknown';
        if (status === 'off') reasons.add('timer_off');
        break;
      }
      const timer = switchOf(entry.timer);
      const follow = entry.follow
        ? need(data.follow, 'coordinator_unread')
        : null;
      const app = entry.follow ? follow?.apps.get(entry.follow) : undefined;
      const web = entry.follow ? need(data.webTimer, 'github_unread') : null;
      let timerFailed = false;
      if (entry.follow && entry.timer) {
        // A web app has no runs of its own, so the web timer's runs count. If
        // that timer fails early, the coordinator never hears of it.
        listed = runsOf(entry.timer, EVERY_RUN).mine;
        const ended = listed.filter(
          ({ outcome }) => outcome !== 'running' && outcome !== 'waiting'
        );
        const byTimer = ended.find(({ scheduled }) => scheduled);
        // A red run whose releasing job ended well only names an app that
        // failed; the timer goes on with the others.
        for (const run of [ended[0], byTimer]) {
          if (!run || run.outcome === 'succeeded') continue;
          // Only the newest runs have their jobs read; a skipped one has none.
          if (run.steps === null && run.outcome !== 'skipped')
            miss('source_unavailable');
          else if (!entry.step || !run.steps?.includes(entry.step))
            timerFailed = true;
        }
        const starts = listed.flatMap((run) =>
          run.scheduled ? run.createdAt : []
        );
        timerStartedAt = starts.length ? Math.max(...starts) : null;
        // The first start is still running: nothing has ended well yet.
        if (timerStartedAt !== null && !byTimer) miss('source_unavailable');
      }
      if (entry.follow) {
        reasons.add('shared_timer');
        if (web && !web.leftOut) miss('github_unread');
        if (follow && !app) miss('source_unavailable');
        // Apps that share a publish job have their failures only here.
        if (app?.attempt && app.attempt.at > (last?.at ?? 0))
          last = app.attempt;
      }
      if (entry.workflow && states && !switchOf(entry.workflow))
        miss('github_unread');
      // After some failures the web timer passes an app over until a release by
      // hand succeeds. Which ones is its own decision, so promise no start.
      const failed =
        last?.outcome === 'failed' || last?.outcome === 'cancelled';
      const waits = entry.follow !== null && (app?.stuck || failed);
      if (waits) reasons.add('waits_after_failure');
      const blocks: [boolean | undefined, ReleaseScheduleReason][] = [
        [follow?.enabled === false || web?.enabled === false, 'driver_off'],
        [web?.leftOut?.includes(entry.follow ?? ''), 'left_out'],
        [follow?.stopped, 'driver_stopped'],
        [timer === 'on' && timerFailed, 'driver_failed'],
        [app?.held, 'app_held'],
        [entry.note === 'policy_held', 'policy_held'],
        [app?.stopped, 'app_stopped'],
        [app?.differs, 'live_differs'],
        [app?.stuck && !failed, 'waits_after_failure'],
        [holdUntil !== null, 'on_hold'],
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
        const due = slot(entry.cron, seenAt - MISSED_AFTER_MS, 'prev');
        const next = slot(entry.cron, now, 'next');
        // Timers are judged by their own starts: a run by hand or by the
        // release clock says nothing about the timer.
        const quiet = (timerStartedAt ?? 0) < due;
        // The list is too short to say when the timer last ran.
        if (quiet && timerStartedAt === null && (listed.at(-1)?.at ?? 0) > due)
          miss('source_unavailable');
        const behind =
          timerStartedAt !== null &&
          (quiet
            ? now - timerStartedAt < LATE_WITHIN_MS &&
              next - due < LATE_WITHIN_MS
            : timerStartedAt - slot(entry.cron, timerStartedAt + 1000, 'prev') >
              MISSED_AFTER_MS);
        // A hold can be extended, so its end promises no start either.
        nextAt = missing || blocked.length || waits ? null : next;
        if (publisherOff()) {
          status = 'off';
          nextAt = null;
          reasons.add('publisher_off');
        } else if (blocked.length) status = 'blocked';
        else if (missing) status = 'unknown';
        else if (last?.outcome === 'running' || last?.outcome === 'waiting')
          status = 'running';
        else if (scheduledSkips) {
          status = 'skipped';
          reasons.add('start_skipped');
        } else if (mine[0]?.outcome === 'nothing') {
          status = 'skipped';
          reasons.add('nothing_released');
        } else {
          // The job of this window ran and ended well, only not by the timer.
          // GitHub does not say whether a person or the release clock did it.
          const covered =
            (quiet || behind) &&
            otherwise &&
            last?.outcome === 'succeeded' &&
            last.at >= due;
          if (!covered && behind) reasons.add('start_late');
          else if (!covered && quiet) reasons.add('start_missed');
          if (covered) status = 'on_schedule';
          else if (quiet && !behind) {
            status = 'missed';
            // Nothing shows that the web timer runs at all.
            if (entry.follow) nextAt = null;
          } else if (last?.outcome === 'failed') status = 'failed';
          else if (behind) status = 'late';
          else status = confirmed();
        }
      }
      break;
    }
  }
  if (otherwise) reasons.add('started_otherwise');
  if (last?.outcome === 'failed') reasons.add('last_attempt_failed');
  // The job ended well, yet people still have the version from before it.
  const signs = entry.also?.some((way) => !way.publishes) ?? false;
  const made = signs ? built : last;
  if (
    made?.outcome === 'succeeded' &&
    live?.publishedAt != null &&
    live.publishedAt < made.at
  )
    reasons.add(signs ? 'signed_not_public' : 'not_live_yet');

  const oneOff =
    entry.id === 'desktop-stable-macos'
      ? entry.also?.find(
          ({ workflow }) => workflow === 'desktop-stable-one-off.yaml'
        )
      : undefined;
  const signingRuns = oneOff
    ? runsOf(oneOff.workflow, oneOff.runs).mine
    : entry.id === 'desktop-canary-macos'
      ? listed.filter((run) => !entry.runs || run.matches.includes(entry.runs))
      : [];
  const signer = oneOff ? 'job:Sign and notarize (release)' : 'job:canary-sign';
  const signed = signingRuns
    .filter(
      (run) => run.steps?.includes(signer) && (!oneOff || run.signedAt != null)
    )
    .sort((a, b) => (b.signedAt ?? b.at) - (a.signedAt ?? a.at))[0];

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
    cron: showCadence ? entry.cron : null,
    nextAt,
    last,
    ...(signed && {
      lastSigned: {
        at: signed.signedAt ?? signed.at,
        outcome: 'succeeded',
        url: signed.url,
      },
    }),
    holdUntil,
    timerStartedAt,
    live,
    packages,
    evidenceUrl: entry.evidence
      ? workflowUrl(entry.evidence)
      : entry.live && isLiveAddress(entry.live)
        ? LIVE_ADDRESSES[entry.live]
        : null,
    checkedAt,
    stale: used.some((reading) => isStale(reading, now)),
  };

  /** Green only when the last attempt ended well. */
  function confirmed(): ReleaseScheduleStatus {
    if (last?.outcome === 'succeeded') return 'on_schedule';
    if (last?.outcome === 'cancelled') {
      reasons.add('last_attempt_cancelled');
      return 'skipped';
    }
    if (last?.outcome === 'skipped') {
      reasons.add('start_skipped');
      return 'skipped';
    }
    reasons.add('source_unavailable');
    nextAt = null;
    return 'unknown';
  }

  function publisherOff() {
    const files = [
      entry.workflow,
      ...(entry.also ?? []).map((a) => a.workflow),
    ];
    // One way that is on, or that cannot be seen, is enough to release.
    return files.every((file) => {
      const publisher = switchOf(file);
      return publisher !== null && publisher !== 'on';
    });
  }
}

const isStale = (
  { at, failed, freshMs }: { at: number; failed: boolean; freshMs?: number },
  now: number
) => failed || now - at > (freshMs ?? STALE_AFTER_MS);

const RANK: Record<ReleaseScheduleStatus, number> = {
  failed: 0,
  missed: 1,
  late: 2,
  blocked: 3,
  skipped: 4,
  running: 5,
  on_schedule: 6,
  unknown: 7,
  off: 8,
  by_hand: 9,
  no_timer: 10,
  elsewhere: 11,
  not_released: 12,
};

/** Rows with a timer come before those without; bare unknowns come last. */
const rankOf = (row: ReleaseScheduleRow) =>
  (row.cron ? 0 : 20) +
  (row.status === 'unknown' && !row.cron ? 13 : RANK[row.status]);

function sourceState(
  readings: readonly ({
    at: number;
    failed: boolean;
    freshMs?: number;
  } | null)[],
  now: number
): { state: ReleaseScheduleSourceState; checkedAt: number | null } {
  const good = readings.filter((reading) => reading !== null);
  if (!good.length) return { state: 'unavailable', checkedAt: null };
  const checkedAt = Math.min(...good.map((reading) => reading.at));
  const state =
    good.length < readings.length
      ? 'partial'
      : good.some((reading) => isStale(reading, now))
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
      github: sourceState([data.states], now),
      coordinator: sourceState([data.follow], now),
      deployments:
        lanes.state === 'ok' && !(data.lanes?.full && data.lanes.runs)
          ? { ...lanes, state: 'partial' }
          : lanes,
      versions: sourceState([...data.live.values(), ...data.npm.values()], now),
    },
    rows,
  };
}
