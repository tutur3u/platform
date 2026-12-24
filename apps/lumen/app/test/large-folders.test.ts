import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

interface Answer { asks: string[]; paths: string[]; connected: string[]; refused: string[]; already: number }
type Said = Answer | string;
let home = '';
let told: { mac: boolean; exact: Said; beside: Said; yes: Said; usual: Said[]; inside: Said; link: Said; version: Said; packages: Said[]; disks: Said[]; tops: Said[]; removed: Said; again: Said; unreadable: Record<string, [alone: Said, between: Said]>; ways: Record<string, Said>; wide: Record<string, Said>; own: Record<string, Said> };
const only = (part: Partial<Answer>): Answer => ({ asks: [], paths: [], connected: [], refused: [], already: 0, ...part });
const each = (said: Record<string, Said>, answer: Said) => Object.fromEntries(Object.keys(said).map((path) => [path, answer]));

beforeAll(async () => {
  // Not on a disk that lives in memory: only what is on the usual one has a second path on a Mac.
  home = mkdtempSync(join(realpathSync(process.platform === 'darwin' ? '/tmp' : tmpdir()), 'lumen-home-'));
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'large-folders-home.ts')], { env: { ...process.env, HOME: home, USERPROFILE: home, LUMEN_TEST_HOME: home }, stdout: 'pipe', stderr: 'pipe', timeout: 50_000 });
  const [out, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const line = out.split('\n').find((item) => item.startsWith('RESULT '));
  if (!line) throw new Error(`Nothing came back: ${out.slice(-1_000)} ${wrong.slice(-2_000)}`);
  told = JSON.parse(line.slice(7));
}, 60_000);
afterAll(() => { if (home && existsSync(join(home, 'Closed'))) chmodSync(join(home, 'Closed'), 0o700); if (home) rmSync(home, { recursive: true, force: true }); });

test('a pasted, dropped or chosen folder that holds nearly everything of a person is only named', () => {
  expect(told.exact).toEqual(only({ asks: ['Documents', 'Desktop', 'Downloads', 'iCloud Drive', 'iCloud', 'Library'], paths: ['~/Documents', '~/Desktop', '~/Downloads', '~/Library/Mobile Documents/com~apple~CloudDocs', '~/Library/Mobile Documents', '~/Library'] }));
  expect(told.beside).toEqual(only({ asks: ['Documents'], paths: ['~/Documents'], connected: ['~/Plans'] }));
  expect(told.yes).toEqual(only({ connected: ['~/Documents'] }));
  expect(told.inside).toEqual(only({ connected: ['~/Documents/Harbour'] }));
});

test('however its path is written, it is the same folder', () => {
  expect(told.mac).toBe(process.platform === 'darwin');
  expect(Object.keys(told.ways).length).toBe(told.mac ? 17 : 11);
  expect(told.ways).toEqual(each(told.ways, only({ asks: ['Documents'], paths: ['~/Documents'] })));
  expect(told.usual).toEqual(Array(told.mac ? 3 : 1).fill(only({ connected: ['~/Documents'] })));
  // The link itself is no folder.
  expect(told.link).toBe('mind_missing');
});

test('the home folder, the whole disk and the data of Lumen stay out under every path, also after a yes', () => {
  expect(told.wide).toEqual(each(told.wide, 'mind_folder_wide'));
  expect(told.own).toEqual(each(told.own, 'mind_folder_own'));
});

test.if(process.platform === 'darwin')('what is one file to a person is no folder, and a dot in a name makes none', () => {
  expect(told.packages).toEqual(['mind_not_source', 'mind_not_source', only({ connected: ['~/Plans'], refused: ['mind_not_source'] })]);
  expect(told.version).toEqual(only({ connected: ['~/Notes v1.2'] }));
});

test('one that cannot be opened is said plainly, and does not hold up the ones beside it', () => {
  const beside = ['~/Outer/Harbour', '~/Plans'];
  const no = (reason: string): [Said, Said] => [reason, only({ connected: beside, refused: [reason] })];
  // A closed folder is connected, and its own line says that Lumen may not open it.
  const closed: [Said, Said] = [only({ connected: ['~/Closed'] }), only({ connected: ['~/Closed', ...beside] })];
  expect(told.unreadable).toEqual({ Lost: no('mind_missing'), Round: no('mind_missing'), Closed: closed, 'Closed.zip': no('mind_no_access') });
});

test('a yes ends when the folder is removed, also while others are looked at', () => {
  const asked = only({ asks: ['Documents'], paths: ['~/Documents'], connected: ['~/Notes v1.2'] });
  // Elsewhere the look can be over before the folder is removed. Then it was still connected.
  const sooner = only({ connected: ['~/Documents', '~/Notes v1.2'], already: 1 });
  if (told.mac) expect(told.removed).toEqual(asked);
  else expect([asked, sooner]).toContainEqual(told.removed as Answer);
  expect(told.again).toEqual(only({ connected: ['~/Documents'], already: 1 }));
});

test.if(process.platform !== 'win32')('the top folder of another disk is asked about', () => {
  const preboot = { asks: ['Preboot'], paths: ['/System/Volumes/Preboot'] };
  expect(told.tops).toEqual([only({ asks: ['dev'], paths: ['/dev'] }), ...(told.mac ? [only(preboot), only({ ...preboot, connected: ['~/Plans'] })] : [])]);
});

test.if(process.platform === 'darwin')('the folder with every disk is asked about like each disk in it', () => {
  expect(told.disks).toEqual([0, 1].map(() => only({ asks: ['Volumes'], paths: ['/Volumes'] })));
});
