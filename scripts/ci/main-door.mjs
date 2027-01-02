#!/usr/bin/env node
// Closes main for a few minutes, so that a release step sees a commit that
// stays the newest. Pull requests keep their checks, place and auto-merge.
//   node scripts/ci/main-door.mjs close --minutes 20 --by Releases --reason "gateway release"
//   node scripts/ci/main-door.mjs open | status | watch
// Reason and name are public. The end and the limits are applied by the Merge
// Verdict workflow, not by this command. Needs `gh` signed in with write access.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DAILY_DOOR_MINUTES,
  DOOR_CONTEXT,
  DOOR_GAP_MINUTES,
  DOOR_HISTORY,
  DOOR_REF,
  doorState,
  doorText,
  MAX_DOOR_MINUTES,
  validText,
} from './main-door-rules.mjs';
import { CONTEXT } from './merge-verdict-rules.mjs';

const REPO = 'tutur3u/platform';
const ACTIONS_APP_ID = 15368;
const QUIET_MS = 90_000;
const CLOSE_LIMIT_MS = 8 * 60_000;
const GRACE_MS = 3 * 60_000;

export function gh(args, input) {
  return JSON.parse(
    execFileSync('gh', ['api', ...args], {
      encoding: 'utf8',
      input: input && JSON.stringify(input),
      timeout: 30_000,
    }) || 'null'
  );
}

const QUERY = `query {
  repository(owner: "tutur3u", name: "platform") {
    main: ref(qualifiedName: "refs/heads/main") { target { oid } }
    door: ref(qualifiedName: "${DOOR_REF}") { target { oid ... on Commit {
      status { context(name: "${DOOR_CONTEXT}") { state } }
      history(first: ${DOOR_HISTORY}) { nodes { oid message committedDate } }
    } } }
    mergeQueue(branch: "main") { entries(first: 20) { nodes {
      headCommit { status { context(name: "${CONTEXT}") { state description } } }
    } } }
  }
}`;

function read(api) {
  const { repository } = api(['graphql', '-f', `query=${QUERY}`]).data;
  const target = repository.door?.target;
  return {
    main: repository.main.target.oid,
    newest: target?.oid ?? null,
    markers: target?.history.nodes ?? [],
    acknowledged: target?.status?.context?.state === 'SUCCESS',
    verdicts: (repository.mergeQueue?.entries.nodes ?? []).map(
      (entry) => entry.headCommit?.status?.context ?? null
    ),
  };
}

// Adds one marker. GitHub refuses the update when another came first.
function mark(api, view, content) {
  const base = api([`repos/${REPO}/git/commits/${view.main}`]);
  const { sha } = api(
    ['-X', 'POST', `repos/${REPO}/git/commits`, '--input', '-'],
    {
      message: JSON.stringify(content),
      tree: base.tree.sha,
      parents: view.newest ? [view.newest] : [],
    }
  );
  if (view.newest)
    api(['-X', 'PATCH', `repos/${REPO}/git/${DOOR_REF}`, '--input', '-'], {
      sha,
      force: false,
    });
  else
    api(['-X', 'POST', `repos/${REPO}/git/refs`, '--input', '-'], {
      ref: DOOR_REF,
      sha,
    });
  return sha;
}

const verdictRequired = (api) =>
  api([`repos/${REPO}/rules/branches/main?per_page=100`]).some(
    (rule) =>
      rule.type === 'required_status_checks' &&
      rule.parameters.required_status_checks.some(
        (check) =>
          check.context === CONTEXT && check.integration_id === ACTIONS_APP_ID
      )
  );

export async function close(
  { by, minutes, reason },
  { api = gh, clock = Date.now, wait = sleep, log = console.log } = {}
) {
  const length = Number(minutes);
  if (!Number.isInteger(length) || length < 1 || length > MAX_DOOR_MINUTES)
    throw new Error(`--minutes must be 1 to ${MAX_DOOR_MINUTES}`);
  if (!validText(reason) || !validText(by))
    throw new Error('--reason and --by need 2 to 59 plain characters each');
  if (!verdictRequired(api))
    throw new Error(`Main does not require "${CONTEXT}", so it cannot close`);
  const before = read(api);
  const state = doorState(before.markers, clock());
  if (state.damaged) throw new Error('The door log cannot be used');
  if (state.door) throw new Error(`Already: ${doorText(state.door)}`);
  const reopened = state.lastEnd + DOOR_GAP_MINUTES * 60_000;
  if (state.lastEnd && clock() < reopened)
    throw new Error(
      `Main stays open until ${new Date(reopened).toISOString()} after the last stop`
    );
  if (state.usedMinutes + length > DAILY_DOOR_MINUTES)
    throw new Error(
      `${state.usedMinutes} of ${DAILY_DOOR_MINUTES} minutes are used in the last 24 hours`
    );
  const until = new Date(clock() + length * 60_000).toISOString();
  const marker = mark(api, before, { until, reason, by });
  log(`Main closes until ${until}. Waiting until nothing can land.`);
  const limit = Math.min(clock() + CLOSE_LIMIT_MS, Date.parse(until));
  let quietSince = null;
  let main = null;
  while (clock() < limit) {
    const view = read(api);
    if (view.newest !== marker)
      throw new Error('The door was opened meanwhile');
    const canLand = view.verdicts.some((item) => item?.state === 'SUCCESS');
    if (view.acknowledged && !canLand) {
      if (view.main !== main) {
        main = view.main;
        quietSince = clock();
      }
      if (clock() - quietSince >= QUIET_MS) {
        log(`Main is closed until ${until}. Newest commit:\n${main}`);
        return { main, until };
      }
    } else main = null;
    await wait(10_000);
  }
  throw new Error(
    `Not confirmed: main may still move. It opens at ${until}; use "open" to open it now`
  );
}

export function open({ api = gh, clock = Date.now, log = console.log } = {}) {
  const view = read(api);
  if (!doorState(view.markers, clock()).door)
    return log('Main is already open');
  mark(api, view, { opened: new Date(clock()).toISOString() });
  log('Main is open; waiting entries land within a few minutes');
}

/** Returns when main is open again. Fails when entries are still held. */
export async function watch({
  api = gh,
  clock = Date.now,
  wait = sleep,
  log = console.log,
} = {}) {
  let end = clock();
  for (;;) {
    const view = read(api);
    const { door } = doorState(view.markers, clock());
    const held = view.verdicts.some((item) =>
      item?.description?.startsWith('Main is closed')
    );
    if (door) end = Date.parse(door.until);
    else if (!held) return log('Main is open');
    if (clock() > end + GRACE_MS)
      throw new Error(
        'Main should be open, but queue entries are still held. Check the Merge Verdict workflow'
      );
    await wait(20_000);
  }
}

function status() {
  const state = doorState(read(gh).markers, Date.now());
  console.log(state.door ? doorText(state.door) : 'Main is open');
  console.log(
    `${state.usedMinutes} of ${DAILY_DOOR_MINUTES} minutes used in the last 24 hours`
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      by: { type: 'string' },
      minutes: { type: 'string' },
      reason: { type: 'string' },
    },
  });
  const commands = { close: () => close(values), open, status, watch };
  try {
    const command = commands[positionals[0]];
    if (!command) throw new Error('Use close, open, status or watch');
    await (positionals[0] === 'close' ? command() : command({}));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
