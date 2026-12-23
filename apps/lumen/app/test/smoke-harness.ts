// Runs test/smoke.sh against a stand-in app (test/fixtures/smoke-fake-app.ts)
// in a throwaway repository, with the app state chosen by the test.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { temporaryHome } from './helpers';
import { naming, recordFrom } from './own-processes';

export const smoke = join(import.meta.dir, 'smoke.sh');

const keyList = [
  { name: 'openai', label: 'OpenAI', set: false, pending: false },
  { name: 'google', label: 'Google', set: false, pending: false },
];
export const safe = {
  keyList,
  keys: { store: 'file', keychain: 'off', available: false, keys: keyList },
  meta: {
    version: '0.0.0',
    providers: [
      { id: 'sample', ready: true },
      { id: 'openai', ready: false },
    ],
  },
};

const installScript = `#!/bin/sh
set -eu
cd "$(dirname "$0")"
printf '{"argv":["install.sh"],"keychain":"%s"}\\n' "\${LUMEN_KEYCHAIN-}" >>calls.log
umask 077
bun -e 'import { Database } from "bun:sqlite"; const db = new Database(process.argv[1]);
  db.run("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)"); db.close();' "$LUMEN_HOME/lumen.db"
`;

export type Call = { argv?: string[]; keychain?: string | null; pid?: number; request?: string; withToken?: boolean; poisoned?: boolean; token?: string };
export type Prepared = ReturnType<typeof prepare>;

/** A fake repository and empty folders under a fresh temporary root, which is also TMPDIR. */
export function prepare(cleanups: (() => void)[], state: Record<string, unknown>, smokeScript = smoke) {
  const temporary = temporaryHome();
  cleanups.push(temporary.cleanup);
  const root = temporary.home;
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  copyFileSync(join(import.meta.dir, 'fixtures', 'smoke-fake-app.ts'), join(repo, 'src', 'cli.ts'));
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'fake-lumen', scripts: { lumen: 'bun src/cli.ts' } }));
  writeFileSync(join(repo, 'install.sh'), installScript, { mode: 0o755 });
  // The rendered-UI check reads the message bundles of the language it checks.
  mkdirSync(join(repo, 'src', 'ui', 'i18n'), { recursive: true });
  for (const language of ['en', 'vi']) {
    writeFileSync(join(repo, 'src', 'ui', 'i18n', `${language}.ts`), `export const ${language} = {};\n`);
  }
  writeFileSync(join(repo, 'state.json'), JSON.stringify({ start: 'serve', keys: safe.keys, meta: safe.meta, ...state }));
  return {
    root,
    repo,
    out: join(root, 'out'),
    command: ['bash', smokeScript, repo, join(root, 'home'), join(root, 'data'), join(root, 'out')],
    env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root, TMPDIR: root, SMOKE_CHROME: 'none' },
  };
}

/** Every file under a folder, with its mode. */
export function filesUnder(folder: string): { path: string; mode: number; plain: boolean }[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) => {
    const path = join(folder, name);
    const stat = statSync(path);
    return { path, mode: stat.mode, plain: stat.isFile() };
  });
}

export function scratchFolders(prepared: Prepared) {
  return readdirSync(prepared.root).filter((name) => name.startsWith('lumen-smoke-scratch.'));
}

export function collect(prepared: Prepared, code: number | null, output: string) {
  const log = join(prepared.repo, 'calls.log');
  const calls: Call[] = existsSync(log)
    ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call)
    : [];
  const tokenFile = join(prepared.root, 'data', 'session-token');
  return {
    code,
    output,
    calls,
    runs: calls.filter((call) => call.argv),
    requests: calls.flatMap((call) => (call.request ? [call.request] : [])),
    token: existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8') : null,
  };
}

export function runSmoke(cleanups: (() => void)[], state: Record<string, unknown>, smokeScript = smoke) {
  const prepared = prepare(cleanups, state, smokeScript);
  const run = Bun.spawnSync(prepared.command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  return { prepared, ...collect(prepared, run.exitCode, run.stdout.toString() + run.stderr.toString()) };
}

/** Longer than a run on a busy machine, and much shorter than a stand-in for Chrome lives. */
export const HANG_MS = 140_000;

/**
 * Runs the smoke until it ends, or until `giveUp` does, and then ends what is left of it. The output goes to a file,
 * not a pipe: a smoke that hangs leaves grandchildren that keep a pipe open, and nothing could return.
 */
export async function boundedRun(prepared: Prepared, env: Record<string, string>, giveUp: () => Promise<unknown> = () => Bun.sleep(HANG_MS)) {
  const file = join(prepared.root, 'smoke-output.txt');
  const started = Date.now();
  const run = Bun.spawn(prepared.command, { env: { ...prepared.env, ...env }, stdout: Bun.file(file), stderr: Bun.file(file) });
  const own = recordFrom(run, prepared.root);
  let ended: string[] = [];
  let hung: boolean, ms: number, left: string[];
  try {
    hung = await Promise.race([run.exited.then(() => false), giveUp().then(() => true)]);
    ms = Date.now() - started;
    left = naming(prepared.root);
  } finally {
    ended = (await own.end()).map(({ command }) => command);
  }
  return { hung, ms, left, ended, code: run.exitCode, output: readFileSync(file, 'utf8') };
}
