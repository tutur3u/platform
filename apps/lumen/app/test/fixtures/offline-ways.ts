// Tries every way out of Lumen in a process of its own and prints what came of each, once with LUMEN_OFFLINE and once without.
// "Another computer" is a server of the test, reached by this computer's own address in its network: not the internet, and
// still not an address of this computer alone. What would ask the real internet is only tried offline.
import { isOffline } from '../../src/net/offline';
import { dispatch } from '../../src/server/router';
import { openApp } from '../../src/app';
import { fetchPublicDocument } from '../../src/data/url-source';
import { readApart } from '../../src/data/text-extract';
import { embed } from '../../src/embeddings/provider';
import { localGenerators } from '../../src/llm/local';
import { downloadVerified } from '../../src/local-ai/download';
import { LmsCommand } from '../../src/local-ai/lms-command';
import { pullModel } from '../../src/local-ai/model-pull';
import { RuntimeSetup } from '../../src/local-ai/runtime-install';
import { resolvePublic } from '../../src/net/public-address';
import { updateRoutes } from '../../src/server/update-routes';
import { geminiLive } from '../../src/voice/gemini-live';
import { WebAccess } from '../../src/web/service';
import { canaryKey, memoryKeychain, temporaryHome } from '../helpers';

const [away, here] = process.argv.slice(2) as [string, string];
const results: Record<string, unknown> = {};
const code = (error: unknown) => (error as { code?: string }).code ?? (error as Error).name;
async function way(name: string, work: () => unknown) {
  try { const value = await work(); results[name] = value === undefined ? 'done' : value; } catch (error) { results[name] = code(error); }
}
const text = async (response: Promise<Response>) => (await response).text();
const signal = () => AbortSignal.timeout(20_000);
const job = () => ({ signal: signal(), report: () => {} });

await way('fetch away', () => text(fetch(`${away}/fetch`)));
await way('fetch away, as a request', () => text(fetch(new Request(`${away}/request`, { method: 'POST', body: 'words' }))));
await way('fetch here', () => text(fetch(`${here}/here`)));
await way('led away from here', () => text(fetch(`${here}/leads-away`)));
await way('fetch here, by its other name', () => text(fetch(`${here.replace('127.0.0.1', 'localhost')}/here`)));
await way('socket away', () => new Promise((resolve, reject) => {
  const socket = new WebSocket(`${away.replace('http', 'ws')}/socket`);
  socket.onopen = () => { socket.close(); resolve('open'); };
  socket.onerror = () => reject(new Error('refused'));
}));
await way('socket here', () => new Promise((resolve, reject) => {
  const socket = new WebSocket(`${here.replace('http', 'ws')}/socket`);
  socket.onopen = () => { socket.close(); resolve('open'); };
  socket.onerror = () => reject(new Error('refused'));
}));
await way('talk', async () => { await geminiLive({ address: away })({ apiKey: 'invented', voice: 'Kore', language: 'en', instruction: '', tools: [] } as never, {} as never); });
await way('a model for Ollama here', () => pullModel('ollama', here, 'invented:1b', 'ask', job()));
let asked = 0;
const lms = new LmsCommand(() => '/invented/lms', async () => true, async () => { asked += 1; return { code: 0, text: 'All runtimes are up-to-date' }; });
await way('parts of LM Studio', () => lms.updates(signal()));
await way('sizes from LM Studio', () => lms.estimate('invented', {}, signal()));
await way('commands to LM Studio', () => asked);
// It could hand these on to another computer without a word.
await way('meaning from LM Studio here', async () => { await embed({ provider: 'lmstudio', model: 'invented', baseURL: `${here}/v1`, endpoint: `${here}/v1/embeddings` }, ['words'], undefined, signal()); });
await way('meaning from another program', async () => { await embed({ provider: 'ollama', model: 'invented', baseURL: here, endpoint: `${here}/api/embed` }, ['words'], undefined, signal()); });

const temporary = temporaryHome();
const chain = memoryKeychain();
let keysRead = 0;
const app = openApp(temporary.home, { keychain: { ...chain, get: (...given) => { keysRead += 1; return chain.get(...given); } }, logsPath: ':memory:', autopilot: isOffline(),
  // Without the switch nothing here may ask the internet, so only a server that is given an address is asked then.
  ...(!isOffline() && { fetch: async () => new Response('', { status: 503 }) }) });
const call = (method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test/api/${path}`, {
  method, ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })) as Promise<Record<string, never>>;
try {
  await app.secrets.set('google', canaryKey());
  app.store.createRecords('default-notes', [{ title: 'Willow', body: 'A tree at the pier' }]);
  await way('meta', async () => ((await call('GET', 'meta')).features as unknown as string[]).includes('offline'));
  app.store.setSetting('local.lmstudio.baseURL', `${here}/v1`);
  app.store.setSetting('local.ollama.baseURL', `${here}/v1`);
  const say = (provider: string, model: string) => async () => (await localGenerators(app.store).find((item) => item.id === provider)!.prepareText!(model))({ system: '', messages: [{ role: 'user', content: 'words' }], signal: signal() });
  await way('words to LM Studio here', say('lmstudio', 'invented'));
  // Whatever answers at Ollama's address without saying what Ollama says of a model.
  await way('words to another program here', say('ollama', 'invented'));
  await way('words to Ollama here', say('ollama', 'proven:1b'));
  app.store.setSetting('local.lmstudio.baseURL', `${away}/v1`);
  app.store.setSetting('local.ollama.baseURL', `${away}/v1`);
  await way('LM Studio at another computer', async () => { await call('POST', 'models/test', { provider: 'lmstudio', model: 'invented' }); });
  await way('Ollama at another computer', async () => { await call('POST', 'models/test', { provider: 'ollama', model: 'invented' }); });
  // It reads the person's files in a process of its own, which has to be closed as well.
  await way('a file', async () => ((await readApart<{ rows?: unknown }>(Buffer.from('a,b\n1,2\n'), 'table:csv')).rows ? 'read' : 'read otherwise'));
  const settings = app.db.query('SELECT key, value FROM meta ORDER BY key').all();
  app.store.setSetting('web.enabled', 'true');
  await way('web', () => new WebAccess({ store: app.store, shared: app.store, secrets: app.secrets, platform: 'darwin' }).usable({ kind: 'all' } as never));
  if (isOffline()) {
    const before = keysRead;
    await way('a cloud model', async () => { await call('POST', 'models/test', { provider: 'google', model: 'gemini-3.8-flash' }); });
    await way('the list of cloud models', async () => { await call('POST', 'models/catalog'); });
    await way('dictation', async () => { await call('POST', 'voice/transcribe', { audio: Buffer.alloc(3_200).toString('base64'), mime: 'audio/wav', style: 'smart', language: 'en', consent: true }); });
    // Agreed to before, and it goes on by itself where nothing holds it.
    await way('cloud index', async () => {
      await call('POST', 'embeddings/cloud', { provider: 'google', model: 'gemini-embedding-2', consent: true });
      for (let turn = 0; turn < 200; turn += 1) {
        const { next } = await call('GET', 'embeddings/status') as { next?: { reason?: string; ready: number } };
        if (next?.reason) return `${next.reason}, ${next.ready} ready`;
        await Bun.sleep(25);
      }
      return 'nothing said';
    });
    await way('keys read', () => keysRead - before);
    await way('usage', () => app.db.query('SELECT provider, model, error_code FROM ai_usage').all());
    await way('settings changed', () => {
      const now = new Map((app.db.query('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map(({ key, value }) => [key, value]));
      return (settings as { key: string; value: string }[]).filter(({ key, value }) => now.get(key) !== value).map(({ key }) => key);
    });
    await way('a web page', () => fetchPublicDocument('https://example.com/'));
    await way('a name', () => resolvePublic('example.com'));
    await way('a download', () => downloadVerified({ url: 'https://ollama.com/invented', bytes: 1, digest: '' }, `${temporary.home}/invented`, new Set(['ollama.com']), job()));
    const setup = new RuntimeSetup(temporary.home);
    await way('install an engine', () => setup.install('ollama', job()));
    await way('start LM Studio', () => setup.start('lmstudio', signal()));
    await way('open Ollama', () => setup.open('ollama', signal()));
    let git = 0;
    const [status, run] = updateRoutes({ git: async () => { git += 1; return { exitCode: 0, stdout: '', stderr: '' }; }, isCheckout: async () => { git += 1; return true; }, start: async () => { git += 1; } } as never);
    await way('look for an update', async () => ((await status!.handle({ query: new URLSearchParams() } as never)) as { error?: string }).error);
    await way('update', () => run!.handle({ body: {} } as never));
    await way('git', () => git);
  }
} finally {
  app.close();
  temporary.cleanup();
}
process.stdout.write(`${JSON.stringify(results)}\n`);
process.exit(0);
