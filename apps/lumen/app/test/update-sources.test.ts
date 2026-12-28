// Updates ask our own address first, and GitHub when it names nothing newer or anything goes wrong there.
import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateFromRelease } from '../src/binary-update';
import type { Fetch } from '../src/net/pinned-fetch';
import { GITHUB, OURS, progress, type Source } from '../src/update/source';
import { updateWindowsFromRelease } from '../src/update/windows';
import { releaseFile, testKey } from './release-signature';

const roots: string[] = [];
const temporary = () => roots[roots.push(mkdtempSync(join(tmpdir(), 'lumen sources-'))) - 1]!;
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const unix = process.platform !== 'win32';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** Our address and GitHub have different bytes of the same version here, so a test sees where a file is from. */
const program = (version: string, from = '') => `#!/bin/sh\n# ${from}\necho ${version}\n`;
const old = program('0.4.9');
const [ourNew, theirNew] = [program('0.4.10', 'ours'), program('0.4.10', 'github')];
const signature = (version: string, sums: string) => releaseFile(new Map([[`download/lumen-v${version}/SHA256SUMS`, sums]]), `download/lumen-v${version}/SHA256SUMS.sig`)!;

type Answer = string | undefined | ((signal: AbortSignal) => Response | Promise<Response>);
/** Both places. The names of ours are those after `/download/`, the names at GitHub are the same ones. */
function places(name: string, ours: Record<string, Answer> = {}, github: Record<string, Answer> = {}) {
  const release = (body: string) => {
    const sums = `${sha(body)}  ${name}\n`;
    return { '0.4.9/SHA256SUMS': `${sha(old)}  ${name}\n`, '0.4.10/SHA256SUMS': sums, '0.4.10/SHA256SUMS.sig': signature('0.4.10', sums), [`0.4.10/${name}`]: body };
  };
  const files: Record<'ours' | 'github', Record<string, Answer>> = {
    ours: { 'latest.json': '{"version":"0.4.10"}', ...release(ourNew), ...ours },
    github: { 'latest.json': '0.4.10\n', ...release(theirNew), ...github },
  };
  const asked: string[] = [];
  const request: Fetch = async (input, init) => {
    const url = String(input);
    expect(init?.redirect).toBe('manual');
    expect(init?.headers).toBeUndefined();
    const place = url.startsWith(OURS.base) ? 'ours' : 'github';
    const path = place === 'ours' ? url.slice(OURS.base.length).replace('latest-2.json', 'latest.json')
      : url.slice(GITHUB.base.length).replace('download/lumen-latest/VERSION', 'latest.json').replace('download/lumen-v', '');
    asked.push(`${place} ${path}`);
    const answer = files[place][path];
    if (typeof answer === 'function') return answer(init!.signal!);
    return answer === undefined ? new Response(null, { status: 404 }) : new Response(answer);
  };
  return { asked, request };
}
const attempt = (place: string, name: string) => ['latest.json', '0.4.9/SHA256SUMS', '0.4.10/SHA256SUMS', '0.4.10/SHA256SUMS.sig', `0.4.10/${name}`].map((path) => `${place} ${path}`);

const never = (signal: AbortSignal) => new Promise<Response>((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
const stuck = (signal: AbortSignal) => new Response(new ReadableStream({
  start(to) {
    to.enqueue(Buffer.from(ourNew.slice(0, 9)));
    signal.addEventListener('abort', () => to.error(signal.reason));
  },
}));
/** A slow line: a piece every 150 ms, for longer than anything may stand still. */
const drip = (text: string) => () => {
  let at = 0;
  return new Response(new ReadableStream({
    async pull(to) {
      if (at >= text.length) return to.close();
      await Bun.sleep(150);
      to.enqueue(Buffer.from(text.slice(at, at += Math.ceil(text.length / 12))));
    },
  }));
};
const moved = (location: string) => () => new Response(null, { status: 302, headers: { location } });
const quick = [{ ...OURS, smallMs: 200, pace: { ms: 200, bytes: 1024 } }, GITHUB] as const;
const quickBoth = [quick[0], { ...GITHUB, smallMs: 200, pace: { ms: 200, bytes: 1 } }] as const;

for (const [system, name] of [['mac and Linux', 'lumen-linux-x64'], ['Windows', 'lumen-windows-x64.exe']] as const) {
  describe.skipIf(!unix)(`updates of the standalone ${system} program`, () => {
    function setup(ours?: Record<string, Answer>, github?: Record<string, Answer>) {
      const home = temporary();
      const executable = join(home, 'lumen');
      writeFileSync(executable, old, { mode: 0o700 });
      const at = places(name, ours, github);
      const shared = { executable, arch: 'x64', request: at.request, key: testKey, ...(ours && { sources: quick }) };
      const run = (args: string[] = [], current = '0.4.9', other: { request?: Fetch; sources?: readonly [Source, Source]; say?: (text: string) => void } = {}) => system === 'Windows'
        ? updateWindowsFromRelease(current, args, { ...shared, ...other, platform: 'win32', sleep: async () => {},
          probe: (candidate) => ({ success: true, stdout: /echo (\S+)/.exec(readFileSync(candidate, 'utf8'))?.[1] ?? '' }) })
        : updateFromRelease(current, args, { ...shared, ...other, platform: 'linux' });
      return { ...at, home, executable, run, now: () => readFileSync(executable, 'utf8') };
    }

    test('come from our address alone when it works', async () => {
      const f = setup();
      expect(await f.run(['--check'])).toContain('0.4.10 is available');
      expect(f.asked.splice(0)).toEqual(['ours latest.json']);
      expect(await f.run()).toContain('Updated Lumen');
      expect(f.now()).toBe(ourNew);
      expect(f.asked).toEqual(attempt('ours', name));
    });

    const sums = `${sha(ourNew)}  ${name}\n`;
    const wrong = program('0.4.8', 'ours');
    test.each(Object.entries<Record<string, Answer>>({
      'a missing address': { 'latest.json': undefined },
      'no connection': { 'latest.json': () => { throw new TypeError('offline'); } },
      'no answer in time': { 'latest.json': never },
      'a server error': { 'latest.json': () => new Response('{"version":"0.4.10"}', { status: 500 }) },
      'a page instead of a version': { 'latest.json': '<html>' },
      'nothing in it': { 'latest.json': 'null' },
      'a version that is no text': { 'latest.json': '{"version":10}' },
      'a version with a path': { 'latest.json': '{"version":"0.4.10/../0.4.10"}' },
      'a version that is not strict': { 'latest.json': '{"version":"0.4.010"}' },
      'an oversized version': { 'latest.json': `{"version":"0.4.10"}${' '.repeat(1024)}` },
      'a redirect to itself': { 'latest.json': moved(`${OURS.base}other.json`) },
      'a redirect to GitHub': { [`0.4.10/${name}`]: moved(`${GITHUB.base}download/lumen-v0.4.10/${name}`) },
      'an installed version it does not have': { '0.4.9/SHA256SUMS': undefined },
      'other checksums of the installed version': { '0.4.9/SHA256SUMS': `${sha('other')}  ${name}\n` },
      'no signature': { '0.4.10/SHA256SUMS.sig': undefined },
      'a slow signature': { '0.4.10/SHA256SUMS.sig': stuck },
      'a wrong signature': { '0.4.10/SHA256SUMS.sig': 'bm90IGEgc2lnbmF0dXJl\n' },
      'the signature of another version': { '0.4.10/SHA256SUMS.sig': signature('0.4.9', sums) },
      'checksums of GitHub': { '0.4.10/SHA256SUMS': `${sha(theirNew)}  ${name}\n` },
      'a missing program': { [`0.4.10/${name}`]: undefined },
      'a damaged program': { [`0.4.10/${name}`]: ourNew.replace('ours', 'evil') },
      'half a program': { [`0.4.10/${name}`]: ourNew.slice(0, 12) },
      'a program that stops halfway': { [`0.4.10/${name}`]: stuck },
      'a program of another version': {
        [`0.4.10/${name}`]: wrong, '0.4.10/SHA256SUMS': `${sha(wrong)}  ${name}\n`, '0.4.10/SHA256SUMS.sig': signature('0.4.10', `${sha(wrong)}  ${name}\n`),
      },
    }))('come whole from GitHub after %s at ours', async (_what, ours) => {
      const f = setup(ours);
      expect(await f.run()).toContain('Updated Lumen');
      expect(f.now()).toBe(theirNew);
      expect(f.asked.slice(f.asked.findIndex((path) => path.startsWith('github')))).toEqual(attempt('github', name));
      expect(readdirSync(f.home)).toEqual(['lumen']);
    });

    test.each([
      ['update_download', { 'latest.json': undefined }], ['update_release', { 'latest.json': 'new' }],
      ['update_signature', { '0.4.10/SHA256SUMS.sig': 'bm90IGEgc2lnbmF0dXJl\n' }], ['update_checksum', { [`0.4.10/${name}`]: 'other' }],
      ['update_changed', { '0.4.9/SHA256SUMS': `${sha('other')}  ${name}\n` }], ['offline', { 'latest.json': () => { throw new TypeError('offline'); } }],
    ] as [string, Record<string, Answer>][])('say what GitHub said when both fail, and change nothing: %s', async (code, github) => {
      for (const ours of [{ 'latest.json': undefined }, { [`0.4.10/${name}`]: 'damaged' }]) {
        const f = setup(ours, github);
        await expect(f.run()).rejects.toThrow(code);
        expect(f.now()).toBe(old);
        expect(readdirSync(f.home)).toEqual(['lumen']);
      }
    });

    test.each([
      ['the version', 'latest.json', 0], ['half the version', 'latest.json', 3], ['the signature', '0.4.10/SHA256SUMS.sig', 0], ['half the signature', '0.4.10/SHA256SUMS.sig', 9],
      ['the program', `0.4.10/${name}`, 0], ['half the program', `0.4.10/${name}`, 12],
    ] as const)('never wait for ever for a real server that goes silent at %s', async (_what, path, sends) => {
      const f = setup();
      let both = false;
      using server = Bun.serve({
        port: 0, hostname: '127.0.0.1', idleTimeout: 0,
        fetch: async (asked) => {
          const url = new URL(asked.url).pathname.replace(/^\/ours\//, OURS.base).replace(/^\/github\//, GITHUB.base);
          const answer = await f.request(url, { redirect: 'manual' });
          if (!(url.startsWith(OURS.base) || both) || !f.asked.at(-1)!.endsWith(` ${path}`)) return answer;
          if (!sends) return new Promise<Response>(() => {});
          const start = (await answer.bytes()).subarray(0, sends);
          return new Response(new ReadableStream({ start(to) { to.enqueue(start); } }));
        },
      });
      const request: Fetch = (url, init) => fetch(String(url).replace(OURS.base, `${server.url}ours/`).replace(GITHUB.base, `${server.url}github/`), init);
      expect(await f.run([], '0.4.9', { request, sources: quick })).toContain('Updated Lumen');
      expect(f.now()).toBe(theirNew);
      writeFileSync(f.executable, old);
      both = true;
      await expect(f.run([], '0.4.9', { request, sources: quickBoth })).rejects.toThrow('too slow');
      expect(f.now()).toBe(old);
      expect(readdirSync(f.home)).toEqual(['lumen']);
      void server.stop(true);
    }, 20_000);

    test('start anew at GitHub on a slow line, and finish there', async () => {
      const f = setup({ [`0.4.10/${name}`]: drip(ourNew) }, { [`0.4.10/${name}`]: drip(theirNew) });
      const said: string[] = [];
      expect(await f.run([], '0.4.9', { say: (text) => said.push(text), sources: [quick[0], { ...GITHUB, pace: { ms: 400, bytes: 1 } }] })).toContain('Updated Lumen');
      expect(said.map((text) => text.split('. ')[0])).toEqual(['Downloading Lumen 0.4.10 from tuturuuu.com', 'Downloading Lumen 0.4.10 from github.com']);
      expect(f.now()).toBe(theirNew);
      expect(f.asked.filter((path) => path.endsWith(name))).toEqual([`ours 0.4.10/${name}`, `github 0.4.10/${name}`]);
      expect(readdirSync(f.home)).toEqual(['lumen']);
    }, 20_000);

    const [same, older] = [{ 'latest.json': '{"version":"0.4.9"}' }, { 'latest.json': '{"version":"0.4.8"}' }];
    test.each([['the installed version', same], ['an older version', older], ['nothing', { 'latest.json': never }]] as [string, Record<string, Answer>][],
    )('come whole from GitHub when ours names %s and GitHub a newer one', async (_what, ours) => {
      const f = setup(ours);
      expect(await f.run(['--check'])).toContain('0.4.10 is available');
      expect(f.asked.splice(0)).toEqual(['ours latest.json', 'github latest.json']);
      expect(await f.run()).toContain('Updated Lumen');
      expect(f.now()).toBe(theirNew);
      expect(f.asked).toEqual(['ours latest.json', ...attempt('github', name)]);
      expect(readdirSync(f.home)).toEqual(['lumen']);
    });

    test('are checked at GitHub too when ours names nothing newer: a bad one is refused, and it is no "up to date"', async () => {
      for (const [github, code] of [
        [{ '0.4.10/SHA256SUMS.sig': 'bm90IGEgc2lnbmF0dXJl\n' }, 'update_signature'],
        [{ '0.4.10/SHA256SUMS': `${sha(old)}  ${name}\n`, '0.4.10/SHA256SUMS.sig': signature('0.4.9', `${sha(old)}  ${name}\n`), [`0.4.10/${name}`]: old }, 'update_signature'],
        [{ [`0.4.10/${name}`]: 'other' }, 'update_checksum'],
      ] as [Record<string, Answer>, string][]) for (const ours of [same, older]) {
        const f = setup(ours, github);
        await expect(f.run()).rejects.toThrow(code);
        expect(f.now()).toBe(old);
        expect(readdirSync(f.home)).toEqual(['lumen']);
      }
    });

    test('are none when neither names a newer version, or ours does not and GitHub fails', async () => {
      for (const ours of [same, older]) for (const github of [same, { 'latest.json': undefined }, { 'latest.json': '<html>' }, { 'latest.json': never }]) {
        const f = setup(ours, { 'latest.json': '0.4.9\n', ...(github !== same && github) });
        for (const args of [[], ['--check']]) expect(await f.run(args, '0.4.9', { sources: quickBoth })).toContain('0.4.9 is up to date');
        expect(f.asked).toEqual(['ours latest.json', 'github latest.json', 'ours latest.json', 'github latest.json']);
        expect(f.now()).toBe(old);
      }
    });

    test('are never older than the installed version', async () => {
      for (const ours of [{}, { 'latest.json': undefined }]) {
        const f = setup(ours);
        await expect(f.run([], '0.4.11')).rejects.toThrow('update_downgrade');
        expect(f.asked).toEqual(['ours latest.json', 'github latest.json']);
        expect(f.now()).toBe(old);
      }
    });

    test('do not go to GitHub because of a fault on this computer', async () => {
      const f = setup();
      writeFileSync(`${f.executable}.update.lock`, 'occupied');
      await expect(f.run()).rejects.toThrow('upgrade_busy');
      expect(f.asked).toEqual(['ours latest.json']);
    });
  });
}

test('a long download says how much is here', () => {
  const said: string[] = [];
  const count = progress((text) => said.push(text), OURS, '0.6.5', 0);
  count(new Uint8Array(1_500_000));
  count(new Uint8Array(1_500_000));
  expect(said.slice(1)).toEqual(['1 MB so far.', '3 MB so far.']);
});
