#!/usr/bin/env node
// Closes main for a few minutes, so that a release step sees a commit that
// stays the newest. Pull requests keep their checks, place and auto-merge.
//   node scripts/ci/main-door.mjs close --minutes 20 --reason "gateway release"
//   node scripts/ci/main-door.mjs open | status | watch
// The reason is public. The end is fixed and is applied by the Merge Verdict
// workflow, not by this command. Needs `gh` signed in with write access.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  activeDoor,
  CONTEXT,
  DOOR_CONTEXT,
  DOOR_REF,
  MAX_DOOR_MINUTES,
} from './merge-verdict-rules.mjs';

const REPO = 'tutur3u/platform';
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
      message committedDate status { context(name: "${DOOR_CONTEXT}") { state } }
    } } }
    mergeQueue(branch: "main") { entries(first: 20) { nodes {
      pullRequest { number }
      headCommit { status { context(name: "${CONTEXT}") { state description } } }
    } } }
  }
}`;

export function read(api = gh) {
  const { repository } = api(['graphql', '-f', `query=${QUERY}`]).data;
  const marker = repository.door?.target ?? null;
  return {
    main: repository.main.target.oid,
    marker,
    acknowledged: marker?.status?.context?.state === 'SUCCESS',
    entries: (repository.mergeQueue?.entries.nodes ?? []).map((entry) => ({
      number: entry.pullRequest?.number,
      verdict: entry.headCommit?.status?.context ?? null,
    })),
  };
}

const canLand = (entry) => entry.verdict?.state === 'SUCCESS';

export async function close(
  { minutes, reason },
  { api = gh, clock = Date.now, wait = sleep, log = console.log } = {}
) {
  const length = Number(minutes);
  if (!Number.isInteger(length) || length < 1 || length > MAX_DOOR_MINUTES)
    throw new Error(`--minutes must be 1 to ${MAX_DOOR_MINUTES}`);
  if (!reason?.trim()) throw new Error('--reason is required, and is public');
  const before = read(api);
  const active = activeDoor(before.marker, clock());
  if (active) throw new Error(`Main is already closed until ${active.until}`);
  if (before.marker) api(['-X', 'DELETE', `repos/${REPO}/git/${DOOR_REF}`]);
  const base = api([`repos/${REPO}/git/commits/${before.main}`]);
  const until = new Date(clock() + length * 60_000).toISOString();
  const marker = api(
    ['-X', 'POST', `repos/${REPO}/git/commits`, '--input', '-'],
    {
      message: JSON.stringify({ until, reason: reason.trim() }),
      tree: base.tree.sha,
      parents: [],
    }
  );
  // Creating a ref that exists fails, so two closings cannot overlap.
  api(['-X', 'POST', `repos/${REPO}/git/refs`, '--input', '-'], {
    ref: DOOR_REF,
    sha: marker.sha,
  });
  log(`Main closes until ${until}. Waiting until nothing can land.`);
  const limit = Math.min(clock() + CLOSE_LIMIT_MS, Date.parse(until));
  let quietSince = null;
  let main = null;
  while (clock() < limit) {
    const view = read(api);
    if (view.marker?.oid !== marker.sha)
      throw new Error('The door was opened or replaced meanwhile');
    if (view.acknowledged && !view.entries.some(canLand)) {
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

export function open({ api = gh, log = console.log } = {}) {
  if (!read(api).marker) return log('Main is already open');
  api(['-X', 'DELETE', `repos/${REPO}/git/${DOOR_REF}`]);
  log('Main is open; waiting entries land within a few minutes');
}

const heldByDoor = (view) =>
  view.entries.some((entry) =>
    entry.verdict?.description?.startsWith('Main is closed')
  );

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
    const door = activeDoor(view.marker, clock());
    if (door) end = Date.parse(door.until);
    else if (!heldByDoor(view)) return log('Main is open');
    if (clock() > end + GRACE_MS)
      throw new Error(
        'Main should be open, but queue entries are still held. Check the Merge Verdict workflow'
      );
    await wait(20_000);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { minutes: { type: 'string' }, reason: { type: 'string' } },
  });
  try {
    if (positionals[0] === 'close') await close(values);
    else if (positionals[0] === 'open') open();
    else if (positionals[0] === 'watch') await watch();
    else if (positionals[0] === 'status') {
      const view = read();
      const door = activeDoor(view.marker, Date.now());
      console.log(door ? `Main is closed until ${door.until}` : 'Main is open');
    } else throw new Error('Use close, open, status or watch');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
