// The sweep uses a Chrome record only as ui-check writes it: a process id, then the profile the
// record is named after, each on a whole line. Any other record cannot show which profile to look
// for, so its scratch folder is kept and reported as NOT CLEANED, whether or not a process still
// runs with the profile, until the record is removed by hand.
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepare } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function run(prepared: ReturnType<typeof prepare>, env: Record<string, string>) {
  const result = Bun.spawnSync(prepared.command, { env: { ...prepared.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
  return result.stdout.toString() + result.stderr.toString();
}

// A scratch folder left by a run whose runner is gone, holding a profile and a record for it.
function leftover(prepared: ReturnType<typeof prepare>, record: (profile: string) => string) {
  const root = join(prepared.root, 'tmp');
  mkdirSync(root);
  const folder = join(root, 'lumen-smoke-scratch.record');
  mkdirSync(folder, { mode: 0o700 });
  writeFileSync(join(folder, 'owner'), `${Bun.spawnSync(['true']).pid}\n`);
  const profile = join(folder, 'chrome-record');
  mkdirSync(profile);
  const text = record(profile);
  writeFileSync(`${profile}.unconfirmed`, text);
  // A data folder that is not empty ends the run right after its sweep.
  mkdirSync(join(prepared.root, 'data'), { recursive: true });
  writeFileSync(join(prepared.root, 'data', 'occupied'), '');
  return { root, folder, profile, text };
}

for (const [shape, record] of [
  ['cut short inside the profile line', (profile: string) => `1\n${profile.slice(0, -4)}`],
  ['with a shortened profile on a whole line', (profile: string) => `1\n${profile.slice(0, -4)}\n`],
  ['naming another folder', (profile: string) => `1\n${join(profile, '..', '..', 'another-profile')}\n`],
  ['naming a profile of that name in another scratch folder', (profile: string) =>
    `1\n${join(profile, '..', '..', 'lumen-smoke-scratch.other', 'chrome-record')}\n`],
  ['naming its profile by a relative path', () => '1\nlumen-smoke-scratch.record/chrome-record\n'],
  ['with only a process id, as runs before profile records wrote', () => '1\n'],
  ['with an empty profile line', () => '1\n\n'],
  ['without the final newline', (profile: string) => `1\n${profile}`],
  ['with a line after the profile', (profile: string) => `1\n${profile}\nmore\n`],
  ['without a process id', (profile: string) => `\n${profile}\n`],
  ['with a process id that is not only digits', (profile: string) => `12a\n${profile}\n`],
  // Two lines in the profile, the last one its own: it ends as it should, but no process carries it.
  ['with a line break inside the profile', (profile: string) => `1\n/x\n${profile}\n`],
] as const) {
  test(`a Chrome record ${shape} keeps its folder, held or not`, async () => {
    const prepared = prepare(cleanups, {});
    const { root, folder, profile, text } = leftover(prepared, record);
    const reason = `NOT CLEANED: the Chrome record ${profile}.unconfirmed is not two lines naming its own profile`;

    const holder = join(prepared.root, 'hold-profile.ts');
    writeFileSync(holder, 'await Bun.sleep(60_000);\n');
    const stillRunning = Bun.spawn([process.execPath, holder, `--user-data-dir=${profile}`], { stdout: 'ignore', stderr: 'ignore' });
    cleanups.push(() => stillRunning.kill('SIGKILL'));
    await Bun.sleep(300);
    const held = run(prepared, { TMPDIR: root });
    expect(held).toContain(reason);
    expect(existsSync(profile)).toBe(true);

    stillRunning.kill('SIGKILL');
    await stillRunning.exited;
    const gone = run(prepared, { TMPDIR: root });
    expect(gone).toContain(reason);
    expect(gone).not.toContain(`removed stale scratch folder ${folder}`);
    expect(existsSync(profile)).toBe(true);
    expect(readFileSync(`${profile}.unconfirmed`, 'utf8')).toBe(text);
  }, 60_000);
}

test('a Chrome record as ui-check writes it lets the folder go once no process holds the profile', () => {
  const prepared = prepare(cleanups, {});
  const { root, folder } = leftover(prepared, (profile) => `1\n${profile}\n`);
  const swept = run(prepared, { TMPDIR: root });
  expect(swept).toContain(`removed stale scratch folder ${folder}`);
  expect(existsSync(folder)).toBe(false);
}, 60_000);
