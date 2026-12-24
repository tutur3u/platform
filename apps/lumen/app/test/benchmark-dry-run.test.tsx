import { afterAll, beforeAll, expect, test } from 'bun:test';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BenchmarkCase } from '../src/benchmark/examples';
import type { BenchmarkFile } from '../src/benchmark/format';
import { I18nProvider } from '../src/ui/i18n';
import { Results } from '../src/ui/routes/benchmark';
import { PUBLIC_CASES, TEST_SET } from '../tools/benchmark/cases';
import { PRICE_DAY, pretendBrowser } from './benchmark-sample';
import { canaryKey, temporaryHome } from './helpers';

/**
 * The real command line from the first budget to a result on the page, in a copy of its own: another home
 * folder, another results file, another day, and services that are all invented. Nothing leaves this computer.
 */
const { home, cleanup } = temporaryHome();
const copy = join(home, 'copy'), account = join(home, 'account'), root = resolve(import.meta.dir, '..');
const results = join(copy, 'src/benchmark/results.json'), key = canaryKey(['sk-', 'proj-']), wrongKey = canaryKey(['sk-ant-', 'api03-']), said: string[] = [];
const secret = 'The lighthouse lamp is painted violet';
const hidden: BenchmarkCase[] = (['en', 'vi'] as const).map((language) => ({ id: `${language}-hidden`, language, kind: 'find', notes: `${secret}.`, question: 'Colour?', needs: [['violet']], never: [] }));
const cases = [...PUBLIC_CASES, ...hidden];
const WRONG = 'en-count-tasks';
const total = (language: 'en' | 'vi') => cases.filter((item) => item.language === language).length;

/** What an invented model answers: everything right but one question. */
const reply = (prompt: string) => {
  const item = cases.find(({ notes, question }) => prompt.includes(notes) && prompt.endsWith(question));
  return !item ? 'spring '.repeat(80) : item.id === WRONG ? '3' : item.needs.map(([first]) => first).join(', ');
};
const event = (value: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(value)}\n\n`);
const chunk = (content?: string) => event({ id: 'c', created: 1, model: 'm', choices: [{ index: 0, delta: content === undefined ? {} : { content }, finish_reason: content === undefined ? 'stop' : null }],
  ...(content === undefined ? { usage: { prompt_tokens: 90, completion_tokens: 80 } } : {}) });
/** An open model's server on this computer. A long text comes in two parts, so that its speed can be timed. */
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) {
  if (new URL(request.url).pathname !== '/v1/chat/completions') return new Response('', { status: 404 });
  const { messages } = await request.json() as { messages: { role: string; content: string }[] };
  const text = reply(messages.at(-1)!.content), long = text.length > 300;
  return new Response(new ReadableStream({ async start(stream) {
    stream.enqueue(chunk(long ? text.slice(0, 200) : text));
    if (long) { await Bun.sleep(300); stream.enqueue(chunk(text.slice(200))); }
    stream.enqueue(chunk());
    stream.close();
  } }), { headers: { 'content-type': 'text/event-stream' } });
} });

beforeAll(() => {
  mkdirSync(account);
  for (const part of ['src', 'tools', 'package.json', 'tsconfig.json']) cpSync(join(root, part), join(copy, part), { recursive: true, filter: (path) => path !== join(root, 'src/ui') });
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
  const files = join(copy, 'tools/benchmark/private-files.ts'), before = readFileSync(files, 'utf8');
  const after = before.replace("join(accountHome(), '.lumen-benchmark')", `join(${JSON.stringify(account)}, '.lumen-benchmark')`);
  // Without this change the copy would use the real ledger of whoever runs the tests.
  if (after === before) throw new Error('The folder of the runner could not be replaced');
  writeFileSync(files, after);
  // An invented computer, because a virtual Mac does not say what kind it is.
  const machine = join(copy, 'tools/benchmark/computer.ts'), own = readFileSync(machine, 'utf8');
  const invented = own.replace("computerIn(run('/usr/sbin/system_profiler', ['SPHardwareDataType']))", "computerIn('  Model Name: Mac mini\\n  Chip: Apple M9\\n  Memory: 64 GB\\n')");
  if (invented === own) throw new Error('The description of the computer could not be replaced');
  writeFileSync(machine, invented);
  writeFileSync(results, JSON.stringify({ format: 1, testSets: [], results: [], corrections: [] }));
  for (const [name, text] of [['key', key], ['wrong-key', wrongKey], ['cases.json', JSON.stringify({ version: TEST_SET.version, cases: hidden })]] as const) writeFileSync(join(home, name), text, { mode: 0o600 });
  // Published results are compared with the last commit, so the copy needs one.
  for (const args of [['init', '-q'], ['add', 'src/benchmark/results.json'], ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'Results']]) {
    if (Bun.spawnSync(['git', '-C', copy, ...args]).exitCode) throw new Error(`git ${args.join(' ')} failed`);
  }
  // The paid service and the day. It is busy exactly once, at its tenth question.
  writeFileSync(join(copy, 'pretend.ts'), `
    import { appendFileSync, existsSync, readFileSync } from 'node:fs';
    ${PRICE_DAY}
    const reach = globalThis.fetch, log = ${JSON.stringify(join(home, 'asked'))}, answers = ${JSON.stringify(cases.map((item) => [item.notes, item.question, reply(`${item.notes}${item.question}`)]))};
    globalThis.fetch = Object.assign(async (input, init) => {
      const url = String(input);
      if (url.startsWith('http://127.0.0.1:')) return reach(input, init);
      if (url !== 'https://api.openai.com/v1/responses' || new Headers(init.headers).get('authorization') !== 'Bearer ${key}') throw new Error('Not an invented service');
      appendFileSync(log, 'x');
      if (readFileSync(log, 'utf8').length === 10) return new Response('busy ${key}', { status: 503 });
      const user = JSON.parse(init.body).input.at(-1).content.map(({ text }) => text).join('');
      const text = answers.find(([notes, question]) => user.includes(notes) && user.endsWith(question))?.[2] ?? 'spring '.repeat(80);
      const events = [{ type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } }, { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm' } },
        { type: 'response.output_text.delta', item_id: 'm', output_index: 0, delta: text }, { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm' } },
        { type: 'response.completed', response: { usage: { input_tokens: 300, output_tokens: 12, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } }];
      return new Response(events.map((each) => 'data: ' + JSON.stringify(each) + '\\n\\n').join(''), { headers: { 'content-type': 'text/event-stream' } });
    }, { preconnect: reach.preconnect });`);
}, 60_000);
afterAll(() => { void server.stop(true); cleanup(); }, 60_000);

async function run(...args: string[]) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/_proxy$|_OPTIONS$/i.test(name)));
  const child = Bun.spawn([process.execPath, '--preload', join(copy, 'pretend.ts'), join(copy, 'tools/benchmark/cli.ts'), ...args], { cwd: copy, env: clean, stdout: 'pipe', stderr: 'pipe' });
  const [out, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  said.push(out, error);
  return { code, text: out + error };
}
function check(done: { code: number; text: string }, code: number, text = '') {
  expect(done.text).toContain(text);
  expect(done.code).toBe(code);
}
const idIn = (text: string) => /^Test (\S+)$/m.exec(text)?.[1] ?? '';
const published = () => JSON.parse(readFileSync(results, 'utf8')) as BenchmarkFile;
const privately = ['--private-cases', join(home, 'cases.json')];

// Open models are only tested on a Mac. The other commands that ask macOS something run for real.
test.skipIf(process.platform !== 'darwin')('a paid and an open model, from the first budget to the page', async () => {
  const paid = ['--key-file', join(home, 'key'), ...privately], begin = ['run', 'paid', '--model', 'gpt-6-luna', '--language', 'en', ...paid];
  check(await run(...begin), 1, 'no spending ledger');
  check(await run('budget', 'open', '--spent', '1.5', '--limit', '5'), 0, 'counted US$1.5000');

  check(await run('run', 'paid', '--model', 'gpt-6-luna', '--language', 'en', '--key-file', join(home, 'wrong-key'), ...privately), 1, 'does not look like a key OpenAI gives out');
  check(await run(...begin, '--notes', secret), 1, 'give away a private question');
  expect(existsSync(join(home, 'asked'))).toBe(false);

  // The first part, then a busy service, then the rest.
  const first = await run(...begin), id = idIn(first.text);
  check(first, 0, `2/${total('en')}`);
  expect(first.text).toContain('Paused');
  check(await run('publish', id, ...privately), 1, 'not finished');
  check(await run('continue', id, '--all', ...paid), 1, 'refused the request (503)');
  check(await run('continue', id, '--all'), 1, '--key-file is needed');
  const rest = await run('continue', id, '--all', ...paid);
  check(rest, 0, 'Finished');
  expect(rest.text).toContain('is the highest possible cost of requests whose real cost is not known');
  // Every question once, the busy one twice, and three writing tasks.
  expect(readFileSync(join(home, 'asked'), 'utf8')).toHaveLength(total('en') + 1 + 3);
  expect((await run('show', id)).text).toContain(`${WRONG}#1: 3  (expected 4)`);

  // An open model on this computer, in the other language.
  const address = ['--url', `http://127.0.0.1:${server.port}/v1`, ...privately];
  const open = await run('run', 'open', '--model', 'sample-8b', '--name', 'Sample Open 8B', '--language', 'vi', '--context', '8192', ...address), other = idIn(open.text);
  check(open, 0, 'Paused');
  check(await run('continue', other, '--all', ...address), 0, 'Finished');

  // Published, corrected, and never twice.
  for (const each of [id, other]) check(await run('publish', each, ...privately), 0);
  check(await run('publish', id, ...privately), 1, 'used twice');
  check(await run('correct', id, '--text', 'One question was unclear.'), 1, '--private-cases is needed');
  check(await run('correct', id, '--text', `Unclear: ${secret}`, ...privately), 1, 'gives away a private question');
  check(await run('correct', id, '--text', 'One question was unclear.', ...privately), 0);
  check(await run('show', id), 0, 'Published from exactly these answers');
  const file = published(), each = 300 * 100 + 12 * 500;
  expect(file.testSets).toEqual([{ ...TEST_SET, cases: { en: total('en'), vi: total('vi') }, privateCases: { en: 1, vi: 1 } }]);
  expect(file.results).toMatchObject([
    { id, date: '2026-12-28', computer: null, cases: total('en'), right: total('en') - 1, wrong: 1, failed: 0, cost: { usd: Number((total('en') * each / 1e9).toFixed(6)), priceDate: '2026-12-23' } },
    { id: other, date: '2026-12-28', cost: null, cases: total('vi'), right: total('vi'), wrong: 0, failed: 0, settings: { contextTokens: 8_192, reasoning: 'off' } },
  ]);
  expect(file.results[1]!.computer?.memoryGb).toBeGreaterThan(0);
  expect(file.results[1]!.tokensPerSecond).toBeGreaterThan(0);
  expect(file.corrections).toMatchObject([{ result: id, withdrawn: false }]);

  // A changed figure is noticed before anything is added to it, and a lost ledger does not start at zero again.
  const good = readFileSync(results, 'utf8'), add = ['-C', copy, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-a', '-m', 'Add'];
  expect(Bun.spawnSync(['git', ...add]).exitCode).toBe(0);
  writeFileSync(results, good.replace('"wrong": 1', '"wrong": 0').replace(`"right": ${total('en') - 1}`, `"right": ${total('en')}`).replace(/"marks": "1*0/, (marks) => `${marks.slice(0, -1)}1`));
  check(await run('show', id), 0, 'changed by hand since: right, wrong, marks do not follow');
  // Committing it does not hide it.
  expect(Bun.spawnSync(['git', ...add]).exitCode).toBe(0);
  check(await run('correct', id, '--text', 'Another word.', ...privately), 1, 'changed by hand');
  writeFileSync(results, good);
  renameSync(join(account, '.lumen-benchmark/spending.sqlite'), join(home, 'lost.sqlite'));
  check(await run('budget', 'open', '--spent', '0'), 1, 'There are paid tests on this computer');
  renameSync(join(home, 'lost.sqlite'), join(account, '.lumen-benchmark/spending.sqlite'));

  // What people see.
  const restore = pretendBrowser('en');
  try {
    const page = renderToStaticMarkup(<I18nProvider><TooltipProvider><Results file={file} onSetUp={() => {}} /></TooltipProvider></I18nProvider>);
    expect(page).not.toContain('No final results yet');
    expect(page).toMatch(/GPT-6 Luna|Sample Open 8B/);
  } finally {
    restore();
  }

  // Neither the key nor a private question is anywhere it should not be.
  const kept = join(account, '.lumen-benchmark');
  const everything = [...said, readFileSync(results, 'utf8'), ...readdirSync(kept, { recursive: true, encoding: 'utf8', withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))];
  expect(everything.filter((text) => text.includes(key) || text.includes(wrongKey))).toEqual([]);
  expect(everything.filter((text) => text.includes(secret))).toEqual([]);
  expect(existsSync(join(kept, 'spending.sqlite'))).toBe(true);
// It takes about half a minute, on a busy computer more.
}, 180_000);
