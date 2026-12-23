#!/usr/bin/env bun
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { version as lumenVersion } from '../../package.json';
import { InvalidBenchmark, privateText } from '../../src/benchmark/check';
import type { BenchmarkLanguage } from '../../src/benchmark/format';
import { redactStoredText } from '../../src/secrets/redact';
import { type Answer, Interrupted, type Question } from './ask';
import { dayOf, givesAway, PUBLIC_CASES, readPrivateCases, TEST_SET, testSet } from './cases';
import { memoryOf, privateNames, thisComputer } from './computer';
import { listRuns, paidBefore, type Plan, progressOf, readRun, runQuestions, startRun, stopRun } from './engine';
import { Ledger } from './ledger';
import { hold } from './lock';
import { askOpen, loadedInLmStudio, localAddress, type OpenReasoning } from './open';
import { askPaid, readKey, REASONING } from './paid';
import { NANO, NoPrice, PAID_MODELS, priceOf, showDollars } from './prices';
import { benchmarkFolder, privateFolder, Refused } from './private-files';
import { PROMPT_VERSION } from './prompt';
import { addCorrection, addResult, changedSince, readResults, resultOf, unchangedResults, writeResults } from './publish';
import { readSkill } from './skills';

const RESULTS = resolve(import.meta.dir, '../../src/benchmark/results.json');
const HELP = `Runs Tuturuuu's own model tests. See tools/benchmark/README.md.

  budget open --limit 10 --spent 0       start the one spending ledger, in US dollars
  budget show                            what is counted and what is left
  run open  --model ID --name NAME ...   test a model on this computer
  run paid  --model ID --key-file PATH   test a paid model
  continue ID [--all]                    go on after the first 5%, --all to the end
  stop ID                                end a test for good
  show [ID]                              all tests, or one
  publish ID --private-cases PATH        add a finished test to the results in Lumen
  correct ID --text TEXT [--withdraw] --private-cases PATH
                                         add a dated correction to a published result`;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true, strict: true,
  options: {
    model: { type: 'string' }, name: { type: 'string' }, maker: { type: 'string' }, 'model-version': { type: 'string' }, compression: { type: 'string' },
    engine: { type: 'string', default: 'LM Studio' }, 'engine-version': { type: 'string' }, url: { type: 'string', default: 'http://127.0.0.1:1234/v1' },
    context: { type: 'string' }, reasoning: { type: 'string', default: 'off' }, temperature: { type: 'string' }, pid: { type: 'string', multiple: true }, 'file-bytes': { type: 'string' },
    'key-file': { type: 'string' }, 'private-cases': { type: 'string' }, language: { type: 'string' }, runs: { type: 'string', default: '1' }, 'max-output': { type: 'string', default: '2048' },
    skill: { type: 'string' }, 'skill-version': { type: 'string' }, notes: { type: 'string' },
    spent: { type: 'string' }, limit: { type: 'string' }, text: { type: 'string' }, withdraw: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
  },
});

function whole(name: 'context' | 'runs' | 'max-output' | 'file-bytes', most: number) {
  const value = flags[name];
  if (value === undefined) return;
  if (!/^\d{1,15}$/.test(value) || Number(value) < 1 || Number(value) > most) throw new Refused('flag', `--${name} must be a whole number from 1 to ${most}.`);
  return Number(value);
}
function money(name: 'spent' | 'limit') {
  const value = flags[name];
  if (!value || !/^\d{1,6}(?:\.\d{1,9})?$/.test(value)) throw new Refused('flag', `--${name} must be an amount in US dollars, such as 12.50.`);
  return Math.round(Number(value) * NANO);
}
function needed(name: 'model' | 'name' | 'key-file' | 'text' | 'private-cases') {
  const value = flags[name];
  if (!value) throw new Refused('flag', `--${name} is needed.`);
  return value;
}

function chosenSkill() {
  const { skill: name, 'skill-version': version } = flags;
  if (!name && !version) return { skill: null, hash: null };
  if (!name || !version) throw new Refused('flag', 'A skill needs --skill and --skill-version.');
  return readSkill(name, version, privateNames());
}

const hiddenCases = () => flags['private-cases'] ? readPrivateCases(flags['private-cases']) : [];
const cases = (language: BenchmarkLanguage) => testSet(language, hiddenCases());

/** Starts a test and asks its first part. Nothing is written before everything it needs has been checked. */
async function start(kind: string | undefined) {
  if (kind !== 'open' && kind !== 'paid') throw new Refused('flag', 'Say what to run: run open, or run paid.');
  direct();
  const model = needed('model');
  if (flags.language !== 'en' && flags.language !== 'vi') throw new Refused('flag', '--language must be en or vi.');
  const language: BenchmarkLanguage = flags.language;
  const set = cases(language), { skill, hash } = chosenSkill();
  const temperature = flags.temperature === undefined ? null : Number(flags.temperature);
  if (temperature !== null && !(temperature >= 0 && temperature <= 2)) throw new Refused('flag', '--temperature must be from 0 to 2.');
  const maxOutputTokens = whole('max-output', 32_768)!;
  const shared = {
    started: new Date().toISOString(), lumenVersion, promptVersion: PROMPT_VERSION, language, runs: whole('runs', 10)!, notes: flags.notes ?? null,
    skill: skill && hash ? { name: skill.name, version: skill.version, hash } : null,
    testSet: { version: TEST_SET.version, hash: set.hash, cases: set.cases.length, privateCount: set.privateCount },
  };
  let plan: Plan;
  if (kind === 'paid') {
    if (temperature !== null) throw new Refused('flag', '--temperature cannot be set for a paid model.');
    const { model: paid } = priceOf(model);
    plan = {
      ...shared, id: '', priceDate: paid.checked, model: { name: paid.name, id: paid.id, version: null, maker: paid.maker, open: false, compression: null },
      engine: { name: `${paid.maker} API`, version: null }, computer: null,
      settings: { contextTokens: null, maxOutputTokens, reasoning: REASONING[paid.provider], temperature: null },
    };
  } else {
    if (!['off', 'low', 'medium', 'high', 'default'].includes(flags.reasoning)) throw new Refused('flag', '--reasoning must be off, low, medium, high or default.');
    const loaded = await loadedInLmStudio(localAddress(flags.url), model);
    const context = whole('context', 100_000_000);
    if (context && loaded?.contextTokens && context !== loaded.contextTokens) throw new Refused('flag', `The model is loaded with a context of ${loaded.contextTokens}, not ${context}.`);
    plan = {
      ...shared, id: '', priceDate: null, computer: thisComputer(),
      model: { name: needed('name'), id: model, version: flags['model-version'] ?? null, maker: flags.maker ?? null, open: true, compression: flags.compression ?? null },
      engine: { name: flags.engine, version: flags['engine-version'] ?? null },
      settings: { contextTokens: loaded?.contextTokens ?? context ?? null, maxOutputTokens, reasoning: flags.reasoning === 'default' ? null : flags.reasoning, temperature },
    };
  }
  const slug = plan.model.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'model';
  plan.id = `${dayOf(plan.started)}-${slug}-${language}${skill ? '-skill' : ''}-${randomBytes(3).toString('hex')}`;
  const { hash: _, ...published } = plan.testSet;
  for (const value of Object.values({ ...plan.model, ...plan.engine, ...published, notes: plan.notes, skillName: skill?.name, skillVersion: skill?.version })) {
    const problem = typeof value === 'string' && !value.startsWith('sha256:') && privateText(value, privateNames());
    if (problem) throw new Refused('private', `One of the texts given for this test ${problem}, so it could never be published.`);
  }
  if (plan.notes && givesAway(plan.notes, hiddenCases())) throw new Refused('private', 'The notes give away a private question or its answer, so they could never be published.');
  const ask = await asking(plan);
  startRun(plan);
  console.log(`Test ${plan.id}`);
  await go(plan, ask, false);
}

/**
 * Each of these could put someone else between this computer and the model, who could then read a key or a
 * private question. A model on this very computer is asked through a proxy too, if one is set. The last two
 * hold options for the program itself, which can do the same.
 */
const BETWEEN = /^(?:(?:https?|all)_proxy|NODE_TLS_REJECT_UNAUTHORIZED|NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA|SSL_CERT_(?:FILE|DIR)|(?:BUN|NODE)_OPTIONS)$/i;
function direct() {
  const between = Object.keys(process.env).find((name) => BETWEEN.test(name) && process.env[name]);
  if (between) throw new Refused('environment', `${between} is set. Unset it before a model is asked.`);
}

/** How this test's model is asked. Everything that could stop it, such as a missing ledger, is found here. */
async function asking(plan: Plan): Promise<{ ask: (question: Question) => Promise<Answer>; close: () => void }> {
  direct();
  if (plan.model.open) {
    const baseURL = localAddress(flags.url);
    // Two models at once would slow each other down.
    const close = hold(privateFolder(benchmarkFolder()), 'open-model', 'Another open model is being tested on this computer. Wait for it.');
    return { close, ask: (question) => askOpen({ baseURL, model: plan.model.id, temperature: plan.settings.temperature, reasoning: plan.settings.reasoning as OpenReasoning | null }, question) };
  }
  const model = PAID_MODELS.find(({ id }) => id === plan.model.id);
  if (!model) throw new NoPrice(`No price is known for ${plan.model.id}.`);
  const key = readKey(needed('key-file'), model);
  const ledger = Ledger.open();
  return { close: () => ledger.close(), ask: (question) => askPaid({ model, key, ledger, run: plan.id }, question) };
}

async function go(plan: Plan, { ask, close }: Awaited<ReturnType<typeof asking>>, all: boolean) {
  let pausing = false;
  const onSignal = () => {
    if (pausing) process.exit(130);
    pausing = true;
    console.log('\nPausing after this question. Press Ctrl+C again to end now.');
  };
  process.on('SIGINT', onSignal);
  try {
    const { skill, hash } = chosenSkill();
    const pids = (flags.pid ?? []).map(Number), fileBytes = whole('file-bytes', Number.MAX_SAFE_INTEGER) ?? (plan.model.open ? (await loadedInLmStudio(localAddress(flags.url), plan.model.id))?.fileBytes : undefined);
    if (pids.some((pid) => !Number.isSafeInteger(pid) || pid < 1)) throw new Refused('flag', '--pid must be the number of a process.');
    if (pids.length && !fileBytes) throw new Refused('flag', '--pid also needs --file-bytes, the size of the model’s files.');
    const outcome = await runQuestions({
      id: plan.id, set: cases(plan.language), skill, skillHash: hash, ask, whole: all, pause: () => pausing,
      memory: pids.length && fileBytes ? () => memoryOf(pids, fileBytes) : undefined,
      onProgress: ({ done, total, right, wrong, failed }, verdict) => console.log(`${done}/${total}  ${verdict}  (${right} right, ${wrong} wrong, ${failed} failed)`),
    });
    console.log(outcome === 'done' ? `Finished. Look at it with: show ${plan.id}` : `Paused. Look at it with: show ${plan.id}, then go on with: continue ${plan.id} --all`);
  } finally {
    process.off('SIGINT', onSignal);
    close();
    if (!plan.model.open) showBudget();
  }
}

function showBudget() {
  const ledger = Ledger.open();
  const { limit, counted, unsettled, left, requests, exceeded } = ledger.spending();
  ledger.close();
  console.log(`Limit ${showDollars(limit)}, counted ${showDollars(counted)}, left ${showDollars(left)}, ${requests} requests.`);
  if (unsettled) console.log(`Of that, ${showDollars(unsettled)} is the highest possible cost of requests whose real cost is not known.`);
  if (exceeded) console.log('A request cost more than the most it could cost. Nothing paid can run until the prices are checked.');
}

function show(id: string | undefined) {
  if (!id) {
    for (const each of listRuns()) {
      const state = readRun(each), { done, total } = progressOf(state);
      console.log(`${each}  ${done}/${total}${state.stopped ? '  stopped' : ''}`);
    }
    return;
  }
  const state = readRun(id), { done, total, right, wrong, failed } = progressOf(state);
  console.log(`${state.plan.model.name}, ${state.plan.language}, test set ${state.plan.testSet.version}\n${done}/${total}: ${right} right, ${wrong} wrong, ${failed} failed`);
  const published = readResults(RESULTS).results.find((item) => item.id === id);
  const changed = published ? changedSince(published, state) : [];
  if (changed.includes('record')) console.log('Published, but these answers are no longer the ones behind the result.');
  else if (published) console.log(changed.length ? `Published, but changed by hand since: ${changed.join(', ')} do not follow from these answers.` : 'Published from exactly these answers.');
  const known = new Map(PUBLIC_CASES.map((item) => [item.id, item]));
  for (const { key, verdict, text, failed: why } of state.answers.values()) {
    if (verdict === 'right') continue;
    // A terminal obeys invisible characters, and this text was written by a model.
    const safe = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 200);
    console.log(`- ${key}: ${why ?? safe}  (expected ${known.get(key.split('#')[0]!)?.needs.map(([first]) => first).join(', ') ?? 'a private answer'})`);
  }
}

async function main() {
  const [command, first] = positionals;
  if (flags.help || !command) return console.log(HELP);
  if (positionals.length > 2) throw new Refused('flag', 'Too many words. See --help.');
  if (command === 'budget' && first === 'open') {
    const earlier = money('spent'), before = paidBefore();
    if (before !== undefined && earlier < Math.max(1, before)) throw new Refused('ledger', `There are paid tests on this computer, which cost at least ${showDollars(before)}. Say with --spent what the services have charged for them.`);
    Ledger.create({ limit: money('limit'), earlier }).close();
    return showBudget();
  }
  if (command === 'budget' && first === 'show') return showBudget();
  if (command === 'run') return start(first);
  if (command === 'show') return show(first);
  if (!first) throw new Refused('flag', 'Say which test.');
  if (command === 'continue') {
    const { plan } = readRun(first);
    return go(plan, await asking(plan), flags.all);
  }
  if (command === 'stop') return stopRun(first);
  if (command === 'publish') {
    const state = readRun(first), hidden = hiddenCases(), en = testSet('en', hidden), vi = testSet('vi', hidden);
    const set = { ...TEST_SET, cases: { en: en.cases.length, vi: vi.cases.length }, privateCases: { en: en.privateCount, vi: vi.privateCount } };
    writeResults(RESULTS, addResult(unchangedResults(), resultOf(state, state.plan.language === 'en' ? en : vi), set, privateNames(), hidden));
    return console.log(`Added ${first} to the results. Look at the change before you commit it.`);
  }
  if (command === 'correct') {
    const file = unchangedResults(), about = file.results.find(({ id }) => id === first);
    // An older test set has an older file of private questions.
    const hidden = readPrivateCases(needed('private-cases'), about?.testSet);
    writeResults(RESULTS, addCorrection(file, { result: first, date: dayOf(Date.now()), text: needed('text'), withdrawn: flags.withdraw }, privateNames(), hidden));
    return console.log(`Added a correction to ${first}.`);
  }
  throw new Refused('flag', 'Unknown command. See --help.');
}

try {
  await main();
} catch (error) {
  // Our own messages are written to be shown. Of anything else only its kind is, as its text could quote a request.
  const own = error instanceof Refused || error instanceof Interrupted || error instanceof NoPrice || error instanceof InvalidBenchmark;
  console.error(own ? redactStoredText(error.message) : `Something went wrong (${error instanceof Error ? error.name : 'unknown'}).`);
  process.exitCode = 1;
}
