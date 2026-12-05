import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { getDefaultConfigPath } from './config';

export const researchCliEntry = join(
  'packages',
  'research-ingest',
  'src',
  'cli',
  'main.ts'
);

const platformPackageName = 'tutur3u';

export interface ResearchFs {
  lstat: (path: string) => {
    isFile: () => boolean;
    mode?: number;
    uid?: number;
  };
  readFile: (path: string) => string;
  realpath: (path: string) => string;
  /** The current user's ID, or undefined where files have no POSIX owner. */
  uid?: () => number | undefined;
}

const nodeFs: ResearchFs = {
  lstat: (path) => lstatSync(path),
  readFile: (path) => readFileSync(path, 'utf8'),
  realpath: (path) => realpathSync(path),
  uid: () => process.getuid?.(),
};

/** Where `ttr research link` records the trusted checkout. */
export function researchRecordPath(env: NodeJS.ProcessEnv = process.env) {
  return join(
    dirname(
      getDefaultConfigPath({
        env,
        homeDir: env.HOME || env.USERPROFILE || homedir(),
        platform: process.platform,
      })
    ),
    'research-checkout.json'
  );
}

/**
 * Accepts `candidate` only when it is an absolute path to a platform checkout:
 * the real root's package.json names the platform and the CLI entry is a
 * regular file inside it. Returns the real root, or an error message.
 */
export function verifyResearchCheckout(
  candidate: string,
  fs: ResearchFs = nodeFs
): { root: string } | { error: string } {
  if (!isAbsolute(candidate))
    return { error: `the checkout path must be absolute: ${candidate}` };
  try {
    const root = fs.realpath(candidate);
    const manifest = JSON.parse(fs.readFile(join(root, 'package.json'))) as {
      name?: unknown;
    };
    if (manifest.name !== platformPackageName)
      return { error: `${root} is not a Tuturuuu platform checkout` };
    const entry = join(root, researchCliEntry);
    if (!fs.lstat(entry).isFile() || !fs.realpath(entry).startsWith(root + sep))
      return { error: `${entry} is not a regular file inside the checkout` };
    return { root };
  } catch {
    return { error: `${candidate} is not a readable platform checkout` };
  }
}

const notConfigured =
  'ttr research needs a trusted platform checkout. Set TTR_RESEARCH_ROOT to its absolute path, or run `ttr research link <checkout>` once.';

/**
 * The link record decides which code `ttr research` runs, so it is trusted
 * only as a regular file owned by the current user with mode 0600. Returns
 * why it is refused, or null. Without POSIX owners (Windows) only the
 * regular-file check applies.
 */
export function recordCustodyError(
  path: string,
  info: ReturnType<ResearchFs['lstat']>,
  uid: number | undefined
): string | null {
  const relink = `Remove it and run \`ttr research link <checkout>\` again for your own checkout.`;
  if (!info.isFile())
    return `ttr research refuses ${path}: it is not a regular file. ${relink}`;
  if (uid === undefined) return null;
  if (info.uid !== uid)
    return `ttr research refuses ${path}: it is owned by user ${String(info.uid)}, not by you (${uid}). ${relink}`;
  const mode = (info.mode ?? 0) & 0o777;
  if (mode !== 0o600)
    return `ttr research refuses ${path}: its mode is ${mode.toString(8).padStart(4, '0')}, not 0600. Run \`chmod 600 ${path}\` if you wrote it, or ${relink.charAt(0).toLowerCase()}${relink.slice(1)}`;
  return null;
}

/**
 * Resolves the checkout only from TTR_RESEARCH_ROOT or the recorded link,
 * never from the current directory, so files planted where the command runs
 * (a dataset dump, a bunfig.toml, a .env) are never executed.
 */
export function resolveResearchCheckout(
  env: NodeJS.ProcessEnv,
  fs: ResearchFs = nodeFs
): { root: string } | { error: string } {
  const fromEnv = env.TTR_RESEARCH_ROOT?.trim();
  if (fromEnv) return verifyResearchCheckout(fromEnv, fs);
  const recordPath = researchRecordPath(env);
  let info: ReturnType<ResearchFs['lstat']>;
  try {
    info = fs.lstat(recordPath);
  } catch {
    return { error: notConfigured };
  }
  const custody = recordCustodyError(recordPath, info, fs.uid?.());
  if (custody) return { error: custody };
  let recorded: unknown;
  try {
    recorded = (JSON.parse(fs.readFile(recordPath)) as { root?: unknown }).root;
  } catch {
    return { error: notConfigured };
  }
  if (typeof recorded !== 'string') return { error: notConfigured };
  return verifyResearchCheckout(recorded, fs);
}

const forwardedEnv = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TZ',
  'NO_COLOR',
  'FORCE_COLOR',
  'SYSTEMROOT',
  'PATHEXT',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
]);

/** The child sees only basic process variables and RESEARCH_* settings. */
export function researchChildEnv(
  env: NodeJS.ProcessEnv,
  callerCwd: string
): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (
      forwardedEnv.has(key.toUpperCase()) ||
      /^RESEARCH_[A-Z0-9_]+$/.test(key)
    )
      child[key] = value;
  }
  child.TTR_RESEARCH_CALLER_CWD = callerCwd;
  return child;
}

type Spawn = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; stdio: 'inherit' }
) => { status: number | null; error?: Error };

interface ResearchDeps {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  fs?: ResearchFs;
  spawn?: Spawn;
  stderr?: { write: (text: string) => void };
  stdout?: { write: (text: string) => void };
  writeRecord?: (path: string, root: string) => void;
}

function writeRecordFile(path: string, root: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify({ root }, null, 2)}\n`, {
    mode: 0o600,
  });
  chmodSync(path, 0o600);
}

// Runs the trusted checkout's framework-free Research CLI so the published SDK
// never bundles private Research workspaces. Bun starts in the checkout root;
// path arguments still resolve from the caller's directory, which the CLI
// receives as TTR_RESEARCH_CALLER_CWD.
export async function runResearchCommand(
  argv: string[] = [],
  deps: ResearchDeps = {}
) {
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const fs = deps.fs ?? nodeFs;
  const stderr = deps.stderr ?? process.stderr;

  if (argv[0] === 'link') {
    const target = argv[1];
    if (!target) {
      stderr.write('Usage: ttr research link <checkout>\n');
      return 2;
    }
    const checked = verifyResearchCheckout(resolve(cwd, target), fs);
    if ('error' in checked) {
      stderr.write(`ttr research link: ${checked.error}\n`);
      return 2;
    }
    const recordPath = researchRecordPath(env);
    (deps.writeRecord ?? writeRecordFile)(recordPath, checked.root);
    (deps.stdout ?? process.stdout).write(
      `ttr research now runs from ${checked.root} (recorded in ${recordPath}).\n`
    );
    return 0;
  }

  const resolved = resolveResearchCheckout(env, fs);
  if ('error' in resolved) {
    stderr.write(`${resolved.error}\n`);
    return 2;
  }
  const { root } = resolved;
  const result = (deps.spawn ?? (spawnSync as Spawn))(
    'bun',
    ['--no-env-file', join(root, researchCliEntry), ...argv],
    { cwd: root, env: researchChildEnv(env, resolve(cwd)), stdio: 'inherit' }
  );
  if (result.error) {
    stderr.write(`ttr research could not start bun: ${result.error.message}\n`);
    return 1;
  }
  return result.status ?? 1;
}
