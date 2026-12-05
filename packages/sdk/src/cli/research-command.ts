import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const researchCliEntry = join(
  'packages',
  'research-ingest',
  'src',
  'cli',
  'main.ts'
);

/** Finds the platform checkout that owns the Research CLI, walking up from `start`. */
export function findResearchCheckout(
  start: string,
  exists: (path: string) => boolean = existsSync
) {
  let current = resolve(start);
  for (;;) {
    if (exists(join(current, researchCliEntry))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

type Spawn = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; stdio: 'inherit' }
) => { status: number | null; error?: Error };

// Runs the checkout's framework-free Research CLI so the published SDK never
// bundles private Research workspaces. Paths resolve from the caller's cwd.
export async function runResearchCommand(
  argv: string[] = [],
  deps: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    exists?: (path: string) => boolean;
    spawn?: Spawn;
    stderr?: { write: (text: string) => void };
  } = {}
) {
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const root =
    findResearchCheckout(env.TTR_RESEARCH_ROOT || cwd, deps.exists) ?? null;
  if (!root) {
    (deps.stderr ?? process.stderr).write(
      'ttr research runs from a Tuturuuu platform checkout (or set TTR_RESEARCH_ROOT).\n'
    );
    return 2;
  }
  const result = (deps.spawn ?? (spawnSync as Spawn))(
    'bun',
    [join(root, researchCliEntry), ...argv],
    { cwd, env, stdio: 'inherit' }
  );
  if (result.error) {
    (deps.stderr ?? process.stderr).write(
      `ttr research could not start bun: ${result.error.message}\n`
    );
    return 1;
  }
  return result.status ?? 1;
}
