import { afterEach, expect, test } from 'bun:test';
import { compileAssets } from '../src/server/assets';
import { anySignal, groupBy } from '../src/ui/lib/older-browsers';

const own = Object.getOwnPropertyDescriptor(Map, 'groupBy')!, any = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
afterEach(() => { Object.defineProperty(Map, 'groupBy', own); Object.defineProperty(AbortSignal, 'any', any); });

test('groups are the same with and without Map.groupBy, in the order in which each begins', () => {
  const tides = [{ day: 'b', high: 3 }, { day: 'a', high: 1 }, { day: 'b', high: 2 }, { day: undefined, high: 9 }];
  const both = () => [[...groupBy(tides, ({ day }) => day)], [...groupBy(new Set([4, 5, 6]), (_, index) => index % 2)], [...groupBy([], String)]];
  const now = both();
  expect(now).toEqual([[['b', [tides[0]!, tides[2]!]], ['a', [tides[1]!]], [undefined, [tides[3]!]]], [[0, [4, 6]], [1, [5]]], []]);
  delete (Map as { groupBy?: unknown }).groupBy;
  expect('groupBy' in Map).toBe(false);
  expect(both()).toEqual(now);
});

for (const older of [false, true]) test(`one of several ends the whole, with its reason, ${older ? 'without' : 'with'} AbortSignal.any`, () => {
  if (older) delete (AbortSignal as { any?: unknown }).any;
  const [page, request] = [new AbortController(), new AbortController()];
  const both = anySignal([page.signal, request.signal]);
  let ended = 0;
  both.addEventListener('abort', () => { ended += 1; });
  expect(both.aborted).toBe(false);
  request.abort('stopped');
  page.abort('closed');
  expect([both.aborted, both.reason, ended]).toEqual([true, 'stopped', 1]);
  // One that had ended before counts at once.
  expect(anySignal([new AbortController().signal, page.signal]).reason).toBe('closed');
});

test('a long name is cut in a browser without Intl.Segmenter, where the page would not start otherwise', async () => {
  const cut = async (before: string) => {
    const child = Bun.spawn([process.execPath, '-e', `${before} const { nameParts } = await import('./src/ui/lib/short-name.ts'); console.log(JSON.stringify([nameParts('Harbour plan'), nameParts('Rạch Lụa takes a reading every 30 minutes')]))`], { stdout: 'pipe', stderr: 'pipe' });
    const [out, fault] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(fault).toBe('');
    return JSON.parse(out);
  };
  const now = await cut('');
  expect(now).toEqual([['Harbour plan'], ['Rạch Lụa takes a reading every ', '30 minutes']]);
  expect(await cut('delete Intl.Segmenter; if (Intl.Segmenter) throw new Error("still there");')).toEqual(now);
}, 30_000);

test('nothing of ours in the page asks the browser for these directly', async () => {
  let built: string[] = [];
  await compileAssets(false, (seen) => { built = seen; });
  // What the page takes from the rest of Lumen, and everything in its own folder, also what is built apart from it.
  const rest = built.map((path) => path.replaceAll('\\', '/')).filter((path) => /^src\/(?!ui\/).+\.tsx?$/.test(path));
  expect(rest.length).toBeGreaterThan(50);
  const ours = [...rest, ...new Bun.Glob('src/ui/**/*.{ts,tsx}').scanSync('.')].map((path) => path.replaceAll('\\', '/'));
  const found: string[] = [];
  for (const path of ours) {
    if (/ui\/lib\/(?:older-browsers|base64|short-name)\.ts$/.test(path)) continue;
    if (/\b(?:Map|Object)\.groupBy\b|\bAbortSignal\.any\b|\.toBase64\(|\.fromBase64\(|\bIntl\.Segmenter\b/.test(await Bun.file(path).text())) found.push(path);
  }
  expect(found).toEqual([]);
}, 60_000);
