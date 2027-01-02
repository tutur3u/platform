// Runs one built app once for each case and lists the programs: bun run.ts plain|app FOLDER
// Prepares the folders, runs four cases and compares the result with the expected one.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, win32 } from 'node:path';

const [version, folder] = process.argv.slice(2);
if ((version !== 'plain' && version !== 'app') || !folder)
  throw new Error('usage: bun run.ts plain|app FOLDER');
if (process.platform !== 'win32') throw new Error('Windows only');
const app = resolve(folder, version);
const exe = join(app, 'lumen-check.exe');
const work = join(process.env.RUNNER_TEMP!, `work-${version}`);
const [marks, here, tools] = ['marks', 'here', 'tools'].map((name) =>
  join(work, name)
) as [string, string, string];
const system = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const powershell = win32.join(
  system,
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);
const explorer = win32.join(win32.dirname(system), 'explorer.exe');
const taskkill = win32.join(system, 'taskkill.exe');
for (const place of [marks, here, tools]) mkdirSync(place, { recursive: true });

const stand = (role: string) => resolve(folder, `${role}.exe`);
const NAMES = ['powershell.exe', 'explorer.exe', 'ffmpeg.exe'];
for (const name of NAMES)
  for (const place of [here, app])
    copyFileSync(stand('other'), join(place, name));
copyFileSync(stand('real'), join(tools, 'ffmpeg.exe'));
const modules = join(
  homedir(),
  'Documents',
  'WindowsPowerShell',
  'Modules',
  'Extra'
);
mkdirSync(modules, { recursive: true });
for (const file of ['Extra.psd1', 'Extra.psm1'])
  copyFileSync(join(import.meta.dir, 'module', file), join(modules, file));

// The usual environment of a desktop app, without the variables of this job.
const env: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (
    value === undefined ||
    /^(path|psmodulepath|nodefaultcurrentdirectoryinexepath)$/i.test(key) ||
    /^(github|actions|runner)_/i.test(key)
  )
    continue;
  env[key] = value;
}
env.Path = `${tools};${process.env.PATH ?? process.env.Path ?? ''}`;
env.CHECK_MARKS = marks;

const lines = (name: string) =>
  existsSync(join(marks, name))
    ? readFileSync(join(marks, name), 'utf8').split('\n').filter(Boolean)
    : [];
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const fresh = () => {
  rmSync(marks, { recursive: true, force: true });
  mkdirSync(marks);
};
const same = (one: string, two: string) =>
  one.toLowerCase() === two.toLowerCase();
async function children(pid: number) {
  const query = `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object { $_.ExecutablePath }`;
  const child = Bun.spawn(
    [powershell, '-NoProfile', '-NonInteractive', '-Command', query],
    { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' }
  );
  return (await new Response(child.stdout).text())
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

type Result = {
  output: { exit?: number; found?: string | null } | null;
  other: string[];
  real: string[];
  children: string[];
};
async function start(kind: string, target?: string): Promise<Result> {
  fresh();
  const child = Bun.spawn([exe, kind, ...(target ? [target] : [])], {
    cwd: here,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const seen = new Set<string>();
  for (
    const end = Date.now() + 15_000;
    child.exitCode === null && Date.now() < end;
    await sleep(200)
  )
    for (const path of await children(child.pid)) seen.add(path);
  const finished = child.exitCode !== null;
  if (!finished)
    Bun.spawnSync([taskkill, '/T', '/F', '/PID', String(child.pid)], {
      stdout: 'ignore',
      stderr: 'ignore',
    });
  await sleep(1_000);
  let output: Result['output'] = null;
  if (finished)
    try {
      output = JSON.parse(await new Response(child.stdout).text());
    } catch {}
  return {
    output,
    other: lines('other.txt'),
    real: lines('real.txt'),
    children: [...seen],
  };
}

let bad = 0;
const say = (name: string, good: boolean, detail: unknown) => {
  console.log(
    `${good ? 'PASS' : 'FAIL'} ${version}, ${name} ${JSON.stringify(detail)}`
  );
  if (!good) bad += 1;
};
try {
  // The prepared programs run and are recorded.
  for (const name of NAMES) {
    fresh();
    Bun.spawnSync([win32.join(system, 'cmd.exe'), '/d', '/c', name], {
      cwd: here,
      env,
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    });
    const other = lines('other.txt');
    say(
      `stand-in ${name} is noticed`,
      other.length === 1 && same(other[0]!, join(here, name)),
      other
    );
  }
  const page = join(work, 'page.html');
  writeFileSync(page, '<!doctype html><title>Check</title>');
  const browser = await start('browser', page);
  Bun.spawnSync([taskkill, '/IM', 'msedge.exe', '/F'], {
    stdout: 'ignore',
    stderr: 'ignore',
  });
  const cases = {
    browser,
    folder: await start('saved', work),
    dialog: await start('picker'),
    program: await start('program'),
  };
  const right: Record<keyof typeof cases, (result: Result) => boolean> = {
    // The expected exit code.
    browser: ({ output }) => output?.exit === 0,
    folder: ({ output, children }) =>
      children.some((path) => same(path, explorer)) ||
      [0, 1].includes(output?.exit ?? -1),
    // This window stays open, so its program has to be running.
    dialog: ({ output, children }) =>
      output === null && children.some((path) => same(path, powershell)),
    program: ({ output, real }) =>
      output?.exit === 0 &&
      real.length === 1 &&
      same(output.found ?? '', join(tools, 'ffmpeg.exe')),
  };
  for (const [name, result] of Object.entries(cases) as [
    keyof typeof cases,
    Result,
  ][]) {
    if (version === 'app') {
      say(
        `${name}: nothing else started`,
        result.other.length === 0,
        result.other
      );
      say(`${name}: the right program started`, right[name](result), result);
    } else if (name !== 'folder') {
      // The comparison has to differ in these cases.
      say(
        `${name}: the difference shows here`,
        result.other.length > 0,
        result
      );
    } else
      console.log(
        `NOTE ${version}, ${name}: ${result.other.length ? 'the difference shows here' : 'no difference here'} ${JSON.stringify(result)}`
      );
  }
} finally {
  rmSync(modules, { recursive: true, force: true });
}
console.log(`RESULT ${version}: ${bad ? 'FAIL' : 'PASS'}`);
process.exit(bad ? 1 : 0);
