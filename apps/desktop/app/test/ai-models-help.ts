import { nativeContract } from '../src/main/engine/contract.ts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AiModelsHost } from '../src/main/ai-models/table.ts';
import { aiModelsTable } from '../src/main/ai-models/table.ts';
import type { KeyRemoval } from '../src/main/ai-models/words.ts';
import type { KeyQuestion } from '../src/main/key-window/key-page.ts';
import type { KeyPlace } from '../src/main/key-window/key-place.ts';
import type { TypedKey } from '../src/main/key-window/key-window.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import type { ModelName } from '../src/shared/ai-models.ts';

export const SECRET = 'made-up-secret-that-no-page-may-see-0000000';
export const KEY = 'an-invented-key-that-opens-nothing-0123';
export const PROJECT = '11111111-1111-4111-8111-111111111111';
export const LOCAL = { provider: 'ollama', model: 'small' };
export const CLOUD = { provider: 'openai', model: 'large' };

const model = (provider: string, name: string, place: string) => ({
  ...{ provider, label: provider, model: name, place },
  sizeBytes: 5,
});
const slot = (id: string, label: string, more: object = {}) => ({
  ...{ id, label, name: `openai.${id}`, set: true, pending: false },
  ...{ removal: null, otherFolder: null, ...more },
});
export const FIRST = slot('default', '', { name: 'openai' });
export const SECOND = slot('0123abcd', 'Bakery');
const EMPTY = { ...FIRST, set: false };

type Heard = { method: string; url: string; body: string; project: unknown };
type Reply = { status?: number; body: unknown };

/** An engine that is not one: it notes what arrives and says what it is told. */
async function standIn(t: TestContext) {
  const heard: Heard[] = [];
  const say = {
    models: [
      model('ollama', 'small', 'device'),
      model('openai', 'large', 'cloud'),
      model('google', 'small', 'cloud'),
    ],
    usual: { ask: null, suggest: null, connect: null } as Record<
      string,
      object | null
    >,
    link: 'off' as string | undefined,
    ask: null as string | null,
    ai: false,
    /** What the engine says of a pause for all of its own work. */
    meta: { version: '0.7.0' } as object,
    first: [] as object[],
    /** What a service says to a key. */
    answer: 'accepted',
    store: 'keychain',
    slots: 'ok',
    openai: {
      ...{ name: 'openai', label: 'OpenAI', access: null as string | null },
      ...{ active: 'default' as string | null, slots: [FIRST, SECOND] },
    },
    /** Answers that are not the usual ones, by method and path. */
    other: new Map<string, Reply>(),
    /** Runs when a request has arrived, before its answer. */
    during: (_asked: string) => {},
  };
  const status = () => ({
    ...{ store: say.store, keychain: 'on', homeId: SECRET, available: true },
    ...{ mac: true, slots: say.slots, keys: [], notice: false },
    providers: [
      say.openai,
      ...['anthropic', 'google', 'tuturuuu-ai'].map((name) => ({
        ...{ name, label: name, active: 'default', access: null },
        slots: [{ ...EMPTY, name }],
      })),
      { name: 'own-web-1', label: 'x', active: null, slots: [] },
    ],
  });
  const usually = (asked: string): unknown => {
    if (asked === 'GET /api/workspaces')
      return {
        ...{ root: PROJECT, current: PROJECT },
        workspaces: [
          {
            ...{ id: PROJECT, name: 'Bakery' },
            projects: [{ id: PROJECT, name: 'Bakery', workspaceId: PROJECT }],
          },
        ],
      };
    if (asked === 'GET /api/models/choices')
      return {
        models: say.models,
        more: [{ provider: 'google', label: 'Google', need: 'key', x: SECRET }],
        usual: { ...say.usual, generate: null },
      };
    if (asked === 'GET /api/local-providers/lmstudio')
      return { baseURL: 'http://127.0.0.1:1234', link: say.link };
    if (asked === 'GET /api/settings')
      return {
        dataDir: SECRET,
        values: { 'default.ask.provider': say.ask, 'logs.verbose': false },
      };
    if (asked === 'GET /api/mind/status')
      return { settings: { ai: say.ai, x: 1 }, ai: { first: say.first } };
    if (asked === 'GET /api/keys') return status();
    if (asked === 'GET /api/meta') return say.meta;
    if (asked === 'POST /api/keys/openai/slots') return { id: '89abcdef' };
    if (asked.endsWith('/check')) return { answer: say.answer };
    if (asked.startsWith('DELETE ')) return { keychainChecked: true };
    return { ok: true };
  };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const { method = '', url = '', headers } = request;
    heard.push({ method, url, body, project: headers['x-lumen-project'] });
    const asked = `${method} ${url}`;
    say.during(asked);
    const reply = say.other.get(asked) ?? { body: usually(asked) };
    response.writeHead(reply.status ?? 200).end(JSON.stringify(reply.body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { heard, say, origin: `http://127.0.0.1:${port}` };
}

export async function aModelsApp(t: TestContext) {
  const { heard, say, origin } = await standIn(t);
  const kept: { keys: unknown; providers: unknown }[] = [];
  const now = {
    engine: {
      origin,
      secret: SECRET,
      contract: nativeContract,
      version: '0.7.0',
    } as {
      origin: string;
      secret: string;
      version: string;
      contract: unknown;
    } | null,
    hasKeys: true,
    files: true,
    filesForKey: true,
    turn: 0,
    clicked: true,
    /** Something lies over Settings, or its window is not in front. */
    behind: false,
    isThere: true,
    /** Where keys go, for each time somebody looks. The last one stays. */
    places: ['keychain'] as (KeyPlace | null)[],
    looks: 0,
    /** What macOS says of the keychain, each time. The last one stays. */
    keychains: [true] as (boolean | null)[],
    /** Whether the keychain has a key no more after its removal. */
    isGone: true,
    watched: [] as string[],
    typed: { key: KEY } as TypedKey | null,
    during: () => {},
    /** Ends when the window for a key may close. */
    until: null as Promise<unknown> | null,
    says: true,
    windows: [] as KeyQuestion[],
    removals: [] as KeyRemoval[],
    chosen: null as ModelName | null,
    canKeep: true,
    changes: 0,
    starts: 0,
  };
  const host: AiModelsHost = {
    get hasKeys() {
      return now.hasKeys;
    },
    engine: () => now.engine,
    async start() {
      now.starts += 1;
      return false;
    },
    project: async () => PROJECT,
    maySend: async () => now.files,
    maySendKey: async () => now.filesForKey,
    lockTurn: () => now.turn,
    keyPlace() {
      const at = Math.min(now.looks, now.places.length - 1);
      now.looks += 1;
      return now.places[at] ?? null;
    },
    hasKeychain: async () =>
      (now.keychains.length > 1 ? now.keychains.shift() : now.keychains[0]) ??
      null,
    async watchRemoval(provider, id) {
      now.watched.push(`${provider} ${id}`);
      return async () => now.isGone;
    },
    async askKey(question, until) {
      now.windows.push(question);
      now.until = until;
      now.during();
      return now.typed;
    },
    async askRemoval(question) {
      now.removals.push(question);
      now.during();
      return now.says;
    },
    chat: {
      get chosen() {
        return now.chosen;
      },
      choose(chosen) {
        if (!now.canKeep) throw new Error('No room');
        now.chosen = chosen;
      },
    },
    kept: {
      read: () => ({ waiting: true }) as never,
      write: (list) => void kept.push(list),
    },
    changed() {
      now.changes += 1;
    },
  };
  const table = aiModelsTable(host);
  const page: Page = { project: null, isCurrent: () => now.isThere };
  const own = createOwnCalls([table], () => true);
  const call = async (name: string, values: unknown = {}) => {
    const answer = await own(name, values, {
      view: 'settings',
      isBehind: () => now.behind,
      wasClicked: () => now.clicked,
      page,
    });
    return answer.ok ? (answer.value as any) : answer.why;
  };
  /** Everything but reading. */
  const changesSent = () =>
    heard.filter(({ method }) => method !== 'GET').map((one) => one);
  return { call, changesSent, heard, kept, now, say, table };
}
