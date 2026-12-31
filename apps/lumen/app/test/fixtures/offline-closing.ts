// Everything that can be under way when Lumen goes offline, in a process of its own because the switch is one for all of it.
import '../../src/net/offline-gate';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AnswerRuns } from '../../src/chat/runs';
import { download, fetchPublicDocument } from '../../src/data/url-source';
import { LmStudio } from '../../src/local-ai/lm-studio';
import { LmsCommand } from '../../src/local-ai/lms-command';
import { pullModel } from '../../src/local-ai/model-pull';
import { refuseApp, RuntimeSetup } from '../../src/local-ai/runtime-install';
import { asOneWork, isOffline, refuseLmStudio, refuseOffline, setOffline } from '../../src/net/offline';
import { awayServer, own } from './away-server';

const home = process.argv[2]!;
const away = await awayServer(own!);
const here = await awayServer('127.0.0.1');
const slow = await awayServer('127.0.0.1');
slow.seen.holds = true;
const part = await awayServer('127.0.0.1');
part.seen.cuts = true;
const code = (error: unknown) => (error as { code?: string }).code ?? (error as Error).name;
const ends = (work: Promise<unknown>) => work.then(() => 'done', code);
const until = async (ready: () => boolean) => {
  for (let turn = 0; turn < 400 && !ready(); turn += 1) await Bun.sleep(10);
  return ready();
};
const results: Record<string, unknown> = {};
const signal = () => AbortSignal.timeout(20_000);

/** A program that notes its number, and stays also when it is asked to end. */
const notesOf = (name: string) => {
  const notes = join(home, `${name}-notes`);
  writeFileSync(join(home, name), `#!/bin/sh\ntrap '' TERM\necho "$$" >> '${notes}'\nwhile :; do sleep 1; done\n`, { mode: 0o700 });
  return () => existsSync(notes) ? readFileSync(notes, 'utf8').trim().split('\n') : [];
};
const [ollama, lms] = [notesOf('ollama'), notesOf('lms')];
const lives = (pid?: string) => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };

results['while open'] = await (await fetch(`${away.address}/ok`)).text();
const reader = (await fetch(`${away.address}/stream`)).body!.getReader();
await reader.read();
const socket = new WebSocket(`${away.address.replace('http', 'ws')}/socket`);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
const setup = new RuntimeSetup(home);
await setup.start('ollama', signal(), '1');
/** The signature check of the command. It is still running when Lumen closes. */
const signature = Promise.withResolvers<boolean>();
const working = {
  'a request': ends(fetch(`${away.address}/hang`)),
  // Which error Bun gives here is its own matter. What counts is that the words stop.
  'an answer on its way': (async () => { for (;;) if ((await reader.read()).done) return; })().then(() => 'done', () => 'ended'),
  'a web page': ends(fetchPublicDocument('http://made-up.example/hang', signal(), (url, limit, stop, large) => download(new URL(`http://made-up.example:${new URL(away.address).port}${url.pathname}`), limit, stop, large, async () => ({ address: own!, family: 4 })))),
  'a command of LM Studio': ends(new LmsCommand(() => join(home, 'lms'), async () => true).runtimes(signal())),
  'an update of LM Studio': ends(new LmsCommand(() => join(home, 'lms'), async () => true).update(signal())),
  'an update before its command': ends(new LmsCommand(() => join(home, 'lms'), () => signature.promise).update(signal())),
  'a model for LM Studio': ends(pullModel('lmstudio', here.address, 'invented', 'ask', { signal: signal(), report: () => {} })),
  'an order LM Studio did not answer yet': ends(pullModel('lmstudio', slow.address, 'invented', 'ask', { signal: signal(), report: () => {} })),
  'half an answer about a download': ends(pullModel('lmstudio', part.address, 'invented', 'ask', { signal: signal(), report: () => {} })),
};
results['under way'] = await until(() => away.heard.filter((path) => path === '/hang').length === 2 && ollama().length === 1 && lms().length === 2 && part.heard.some((path) => path.includes('/status/')) && slow.heard.length === 1 && here.heard.some((path) => path.includes('/status/')));
// A request that has ended. Its connection must go as well, or it would stand open when Lumen closes.
const busy = away.open.size;
await (await fetch(`${away.address}/ok`)).text();
await until(() => away.open.size <= busy);
results['kept after an answer'] = away.open.size - busy;
const count = away.seen.connections;
/** Between two steps when Lumen closes, so no request of it is open. */
const closed = Promise.withResolvers<void>();
const opened = Promise.withResolvers<void>();
/** The memory check before LM Studio loads a model. No request is open while it looks. */
const checking = Promise.withResolvers<void>();
let checks = 0;
const studio = new LmStudio(fetch, undefined, undefined, { allow: async () => { checks += 1; await checking.promise; } } as never);
here.seen.model = true;
const load = ends(asOneWork(() => studio.ready(`${here.address}/v1`, 'invented', {}, signal())));
await until(() => checks === 1);
/** Work inside work that began before, and one that uses no request of its own. */
const inner = asOneWork(async () => { await opened.promise; return [await ends(asOneWork(() => fetch(`${here.address}/ok`))), await ends((async () => refuseOffline())()), await ends((async () => refuseLmStudio())()), await ends((async () => refuseApp())()), await ends(setup.start('ollama', signal(), '1'))]; });
/** A whole answer of a chat, read as a stream before its next step. */
const runs = new AnswerRuns(() => '');
const chat = runs.start({ chat: 'invented', run: 'invented', local: false, erasures: '', draft: true } as never, async () => {
  await closed.promise;
  for await (const _ of new Blob(['words']).stream().pipeThrough(new TextDecoderStream())) await Bun.sleep(1);
  await fetch(`${here.address}/ok`);
  return {} as never;
}).text();
const steps = [closed, opened].map((moment) => asOneWork(async () => { await moment.promise; return ends(fetch(`${here.address}/ok`)); }));

const began = performance.now();
await setOffline(true);
results['confirmed in time'] = performance.now() - began < 2_500;
// Right then, not a moment later.
results['programs from before'] = [...ollama().slice(0, 1), ...lms()].filter(lives).length;
closed.resolve();
signature.resolve(true);
checking.resolve();
results['a load after its memory check'] = [checks, await load, here.heard.filter((path) => path === '/api/v1/models/load').length];
results['the next step'] = await steps[0];
results['the next step of an answer'] = JSON.parse((await chat).trim().split('\n').at(-1)!).code;
results.ended = Object.fromEntries(await Promise.all(Object.entries(working).map(async ([name, work]) => [name, await Promise.race([work, Bun.sleep(5_000).then(() => 'goes on')])])));
results['commands begun'] = lms().length;
await until(() => away.open.size === 0);
results['open to the other computer'] = away.open.size;
await Bun.sleep(300);
// Shut in on a Mac, not started again anywhere else.
results['programs now'] = ollama().filter(lives).length;
results.next = await ends(fetch(`${away.address}/ok`));
results.ahead = await ends((async () => fetch.preconnect(away.address))());
results['this computer'] = await (await fetch(`${here.address}/ok`)).text();
if (process.platform !== 'darwin') results['start again'] = await ends(setup.start('ollama', signal(), '1'));
await Bun.sleep(300);
results['connections while closed'] = away.seen.connections - count;
const asked = away.heard.length;

await setOffline(false);
await Bun.sleep(500);
results['asked again by itself'] = away.heard.length - asked;
opened.resolve();
results['a step after opening'] = await steps[1];
results['work inside it'] = await inner;
results.reopened = [isOffline(), await (await fetch(`${away.address}/ok`)).text()];
// Several changes at once: the last one counts, for the programs as well.
await setup.start('ollama', signal(), '1');
await Promise.all([setOffline(true), setOffline(false), setOffline(true)]);
await Bun.sleep(300);
results['after three changes'] = [isOffline(), await ends(fetch(`${away.address}/ok`)), ollama().filter(lives).length];
setup.close();
runs.close();
results['programs in the end'] = await until(() => !ollama().some(lives));
process.stdout.write(`${JSON.stringify(results)}\n`);
process.exit(0);
