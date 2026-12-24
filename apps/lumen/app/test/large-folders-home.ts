// Runs apart, with a new and empty home folder of its own, so that no yes here can reach the folders of a real person.
import { chmodSync, existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { dispatch } from '../src/server/router';
import { memoryKeychain } from './helpers';

const home = homedir();
if (!process.env.LUMEN_TEST_HOME || home !== process.env.LUMEN_TEST_HOME || home !== realpathSync(home) || existsSync(join(home, 'Documents'))) throw new Error('This needs a new home folder of its own');
const cloud = 'Library/Mobile Documents/com~apple~CloudDocs';
for (const place of ['Documents/Harbour', 'Desktop', 'Downloads', cloud, 'Plans', 'Outer/Lumen/Within', 'Outer/Harbour', 'Notes v1.2', 'Tide.pages', 'Ferry.app/Contents', 'Closed']) mkdirSync(join(home, place), { recursive: true });
writeFileSync(join(home, 'Tide.pages/Index.zip'), 'x');
symlinkSync(home, join(home, 'Plans/way'));
symlinkSync(dirname(home), join(home, 'Plans/up'));
symlinkSync(join(home, 'Documents'), join(home, 'Plans/link'));
symlinkSync(join(home, 'Nowhere'), join(home, 'Lost'));
symlinkSync(join(home, 'Round'), join(home, 'Round'));
writeFileSync(join(home, 'Closed.zip'), 'x');
for (const place of ['Closed', 'Closed.zip']) chmodSync(join(home, place), 0);

let chosen: string[] = [];
const app = openApp(join(home, 'Outer/Lumen'), { keychain: memoryKeychain(), logsPath: ':memory:', picker: async () => chosen });
app.mind.configure({ running: false });
const call = (method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
}));
/** What is asked about, what was connected or why not. Nothing stays connected. */
async function ask(paths: string[], { whole, window }: { whole?: true; window?: true } = {}) {
  chosen = paths;
  try {
    const reply = await (window ? call('POST', '/api/mind/sources/pick', { kind: 'any', prompt: 'Choose' }) : call('POST', '/api/mind/sources', { paths, whole })) as { whole: { name: string; path: string }[]; refused: { reason: string }[]; already: number };
    return { asks: reply.whole.map(({ name }) => name), paths: reply.whole.map(({ path }) => path.replace(home, '~')), connected: app.mind.sources.list().map(({ path }) => path.replace(home, '~')).sort(), refused: reply.refused.map(({ reason }) => reason), already: reply.already };
  } catch (error) {
    if (!(error instanceof LumenError)) throw error;
    return error.code;
  } finally { for (const { id } of app.mind.sources.list()) app.mind.sources.remove(id); }
}
const at = (...places: string[]) => places.map((place) => join(home, place));
const data = `/System/Volumes/Data${home}`;
const mac = process.platform === 'darwin' && existsSync(data);
const result = {
  mac,
  exact: await ask(at('Documents', 'Desktop', 'Downloads', cloud, 'Library/Mobile Documents', 'Library')),
  ways: {} as Record<string, unknown>, wide: {} as Record<string, unknown>, own: {} as Record<string, unknown>,
  beside: await ask(at('Documents', 'Plans')),
  yes: await ask(at('Documents'), { whole: true }),
  /** Written in another way, it is connected by its usual path all the same, so it cannot be there twice. */
  usual: [] as unknown[],
  inside: await ask(at('Documents/Harbour')),
  link: await ask(at('Plans/link')),
  version: await ask(at('Notes v1.2')),
  unreadable: {} as Record<string, unknown>, removed: null as unknown, again: null as unknown,
  disks: mac ? [await ask(['/Volumes']), await ask(['/System/Volumes/Data/Volumes'])] : [],
  // Disks of their own that every Mac has, and the first one Linux too. Never with a yes.
  tops: [await ask(['/dev']), ...(mac ? [await ask(['/System/Volumes/Preboot']), await ask(['/System/Volumes/Preboot/', `${home}/Plans`])] : [])],
  packages: [await ask(at('Tide.pages')), await ask(at('Ferry.app')), await ask(at('Tide.pages', 'Plans'))],
};
const documents = [`${home}/Documents/`, `${home}/./Documents`, `${home}/Plans/../Documents`, `${home}//Documents`, '~/Documents', `${home}/Plans/way/Documents`, ...(mac ? [`${home}/documents`, `${data}/Documents`, `${data}/DOCUMENTS`] : [])];
for (const path of documents) for (const window of [undefined, true] as const) if (!window || !path.startsWith('~')) result.ways[`${window ? 'window ' : ''}${path.replace(home, 'HOME')}`] = await ask([path], { window });
for (const path of [`${home}/Plans/way/Documents`, ...(mac ? [`${home}/documents`, `${data}/Documents`] : [])]) result.usual.push(await ask([path], { whole: true }));
const wide = [home, `${home}/`, '~', '/', `${home}/Plans/up/${basename(home)}`, ...(mac ? [home.toUpperCase(), data, '/System/Volumes/Data', '/System/Volumes', '/System'] : [])];
// Also a yes does not let these in.
for (const path of wide) for (const whole of [undefined, true] as const) result.wide[`${whole ? 'yes ' : ''}${path.replace(home, 'HOME')}`] = await ask([path], { whole });
for (const path of [...at('Outer', 'Outer/Lumen', 'Outer/Lumen/Within', 'Plans/way/Outer', 'Plans/way/Outer/Lumen', 'Plans/way/Outer/Lumen/Within'), ...(mac ? [`${data}/Outer`, `${home}/outer/lumen`, `${home}/outer/lumen/within`] : [])]) result.own[path.replace(home, 'HOME')] = await ask([path], { whole: true });
for (const path of ['Lost', 'Round', 'Closed', 'Closed.zip']) result.unreadable[path] = [await ask(at(path)), await ask(at('Outer/Harbour', path, 'Plans'))];
// Removed while the one before it is still looked at. An earlier yes does not count for it any more.
await call('POST', '/api/mind/sources', { paths: at('Documents'), whole: true });
const under = ask(at('Notes v1.2', 'Documents'));
await Bun.sleep(5);
for (const { id, path } of app.mind.sources.list()) if (path === join(home, 'Documents')) app.mind.sources.remove(id);
result.removed = await under;
await call('POST', '/api/mind/sources', { paths: at('Documents'), whole: true });
result.again = await ask(at('Documents'));
app.close();
console.log(`RESULT ${JSON.stringify(result)}`);
