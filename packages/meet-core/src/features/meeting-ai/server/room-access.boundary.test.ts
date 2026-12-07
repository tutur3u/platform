// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The room's sharing and preview flags reach the server only through
 * `readMeetingRoomPolicy`. Any other source file in the workspace that names
 * the Durable Object `/room-state` endpoint fails this guard, except the
 * realtime service that owns the endpoint, listed file by file below.
 */
const POLICY_MODULE =
  'packages/meet-core/src/features/meeting-ai/server/room-access.ts';
const OWNER = 'apps/meet-realtime/';
/**
 * Files in the Worker that owns `/room-state` and may name it directly. The
 * list is pinned below: adding a file, or a file outside the owner, fails.
 */
const ENDPOINT_OWNER_FILES = [
  {
    file: 'apps/meet-realtime/src/meet-room-worker.ts',
    role: 'serves',
    why: 'Routes GET and PATCH /room-state to the room Durable Object.',
  },
  {
    file: 'apps/meet-realtime/src/room-do.ts',
    role: 'serves',
    why: 'The Durable Object handler that answers /room-state.',
  },
  {
    file: 'apps/meet-realtime/src/integration-check.ts',
    role: 'probe',
    why: 'Deploy probe against a synthetic room and workspace, not a meeting.',
  },
  {
    file: 'apps/meet-realtime/scripts/verify-worker-runtime.mjs',
    role: 'probe',
    why: 'Local Worker runtime check against disposable rooms.',
  },
  {
    file: 'apps/meet-realtime/tests/scale-local.ts',
    role: 'probe',
    why: 'Local load test against disposable rooms.',
  },
  {
    file: 'apps/meet-realtime/src/room-do-empty-lifecycle.test.ts',
    role: 'probe',
    why: 'Unit test calling the Durable Object directly for empty-room lifecycle.',
  },
  {
    file: 'apps/meet-realtime/src/room-do-event.contract.test.ts',
    role: 'probe',
    why: 'Unit test calling the Durable Object directly for event-room rules.',
  },
  {
    file: 'apps/meet-realtime/src/room-do-settings.test.ts',
    role: 'probe',
    why: 'Unit test calling the Durable Object directly for settings writes.',
  },
  {
    file: 'apps/meet-realtime/src/room-do-workspace-defaults.test.ts',
    role: 'probe',
    why: 'Unit test calling the Durable Object directly for workspace defaults.',
  },
] as const;
const OWNER_FILES = new Set<string>(
  ENDPOINT_OWNER_FILES.map(({ file }) => file)
);
const SOURCE = /\.(?:[cm]?[jt]sx?|dart|rs|py|go|swift|kt)$/;
const SKIPPED = /(?:^|\/)(?:node_modules|dist)\//;
const STRING = /(['"`])(?:\\.|(?!\1)[^\\])*\1/g;
// `/room-state` as a path, or the bare `'room-state'` segment. Import
// specifiers (`./room-state`), file names and query keys do not match.
const ENDPOINT = /(?<!\.)\/room-state(?![\w.-])|^.room-state.$/;
const SERVING = /pathname\s*===\s*(['"])\/room-state\1/g;

/** String literals that name the endpoint, ignoring comment-only lines. */
export function endpointReferences(source: string) {
  return source
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line))
    .flatMap((line) => line.match(STRING) ?? [])
    .filter((literal) => ENDPOINT.test(literal));
}

function workspaceSources() {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
  }).trim();
  const files = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\0')
    .filter((file) => SOURCE.test(file) && !SKIPPED.test(file));
  return { root, files };
}

/**
 * A tracked path's contents, or null when the working tree has no file there
 * (deleted, or a directory such as a submodule). Reads once, with no prior
 * existence check.
 */
function readTrackedSource(full: string) {
  try {
    return readFileSync(full, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'EISDIR') return null;
    throw error;
  }
}

function isPolicyModule(file: string) {
  return (
    file === POLICY_MODULE ||
    (file.startsWith(POLICY_MODULE.replace(/\.ts$/, '.')) &&
      file.endsWith('.test.ts'))
  );
}

describe('room-state boundary', () => {
  it('pins the endpoint owner list to nine files inside the realtime Worker', () => {
    expect(ENDPOINT_OWNER_FILES).toHaveLength(9);
    expect(OWNER_FILES.size).toBe(9);
    expect([...OWNER_FILES].sort()).toEqual([
      'apps/meet-realtime/scripts/verify-worker-runtime.mjs',
      'apps/meet-realtime/src/integration-check.ts',
      'apps/meet-realtime/src/meet-room-worker.ts',
      'apps/meet-realtime/src/room-do-empty-lifecycle.test.ts',
      'apps/meet-realtime/src/room-do-event.contract.test.ts',
      'apps/meet-realtime/src/room-do-settings.test.ts',
      'apps/meet-realtime/src/room-do-workspace-defaults.test.ts',
      'apps/meet-realtime/src/room-do.ts',
      'apps/meet-realtime/tests/scale-local.ts',
    ]);
    for (const { file, why } of ENDPOINT_OWNER_FILES) {
      // Exact file paths only: no globs, prefixes or directories.
      expect(file.startsWith(OWNER)).toBe(true);
      expect(file).toMatch(/^[\w./-]+\.[cm]?[jt]s$/);
      expect(path.posix.normalize(file)).toBe(file);
      expect(why.length).toBeGreaterThan(0);
    }
  });

  it('recognises direct reads and writes of the endpoint', () => {
    for (const fetchSource of [
      "endpoint.pathname = '/room-state';",
      'await fetch(`${origin}/room-state`, { method: "PATCH" });',
      "new Request('https://room.invalid/room-state?eventAudit=1')",
      "new URL('room-state', base)",
    ])
      expect(endpointReferences(fetchSource)).toHaveLength(1);
    for (const other of [
      "import { send } from './room-state';",
      "import { handle } from './room-state-request';",
      "queryKey: ['meet-room-state', meetingId]",
      "it('skips reads for read-only room-state tokens', run);",
      " * the room's `/room-state` policy",
      "'apps/meet-realtime/src/room-state.ts',",
    ])
      expect(endpointReferences(other)).toEqual([]);
  });

  it('keeps every reader and writer behind readMeetingRoomPolicy', () => {
    const { root, files } = workspaceSources();
    const found = new Map<string, string[]>();
    for (const file of files) {
      const source = readTrackedSource(path.join(root, file));
      if (!source?.includes('room-state')) continue;
      const refs = endpointReferences(source);
      if (refs.length) found.set(file, refs);
    }

    expect(found.get(POLICY_MODULE)).toEqual(["'/room-state'"]);
    const outside = [...found.keys()].filter(
      (file) => !isPolicyModule(file) && !OWNER_FILES.has(file)
    );
    expect(outside).toEqual([]);
    // A listed file that stops naming the endpoint leaves the list.
    expect([...OWNER_FILES].filter((file) => !found.has(file))).toEqual([]);
    for (const { file, role } of ENDPOINT_OWNER_FILES) {
      if (role !== 'serves') continue;
      const source = readFileSync(path.join(root, file), 'utf8');
      expect(source.match(SERVING)?.length ?? 0).toBe(found.get(file)?.length);
    }
  }, 120_000);
});
