import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { nativeContract } from '../src/main/engine/contract.ts';
import { KeptDownloads } from '../src/main/local-models/kept-downloads.ts';
import { localModelsTable } from '../src/main/local-models/table.ts';
import type { Deletion, Yes } from '../src/main/local-models/words.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';

export const SECRET = 'made-up-secret-that-no-page-may-see-0000000';
export const SMALL = { service: 'ollama', model: 'small:latest' };
export const CLOUD = { provider: 'openai', model: 'large' };
const model = (provider: string, name: string, place: string) => ({
  ...{ provider, label: provider, model: name, place },
});
const LARGE = { ...model('openai', 'large', 'cloud'), label: 'OpenAI' };

/** Lumen's engine as far as this part speaks with it, and the app around it. */
export async function aLocalApp(t: TestContext) {
  const heard: { asked: string; body: any }[] = [];
  const say = {
    ollama: { state: 'running', baseURL: 'http://localhost:11434/v1' },
    installed: ['small:latest'],
    loaded: [] as string[],
    jobs: {} as Record<string, object>,
    isPaused: false,
    ask: null as { provider: string; model: string } | null,
    off: false,
    link: 'off' as string | undefined,
    mind: {
      settings: {
        ...{ running: false, ai: false, aiChats: false },
        ...{ aiDaily: 10, aiDailyUsd: null, secret: SECRET },
      },
      ai: {
        first: [] as object[],
        models: { links: null as object | null, other: null as object | null },
      },
    },
    /** The engine says no, by method and path. */
    no: new Map<string, { status: number; error: string }>(),
  };
  const usual = (asked: string): unknown => {
    const values: Record<string, string | null> = {
      'default.ask.provider': say.off ? 'off' : (say.ask?.provider ?? null),
      'default.ask.model': say.ask?.model ?? null,
    };
    for (const job of ['suggest', 'connect'])
      for (const part of ['provider', 'model'])
        values[`default.${job}.${part}`] = null;
    if (asked === 'GET /api/local-providers')
      return [
        {
          ...{ id: 'ollama', label: 'Ollama', ...say.ollama },
          models: say.installed.map((id) => ({
            ...{ id, sizeBytes: 5_000_000_000, digest: SECRET },
          })),
        },
        {
          ...{ id: 'lmstudio', label: 'LM Studio', state: 'offline' },
          ...{ baseURL: 'http://localhost:1234/v1', models: [] },
          ...(say.link && { linkShown: say.link }),
        },
      ];
    if (asked === 'GET /api/local-ai/machine')
      return {
        ...{ platform: 'darwin', arch: 'arm64', memoryBytes: 18e9 },
        ...{ usableBytes: 13e9, freeBytes: 9e9, cores: 10 },
        apps: [{ name: SECRET, bytes: 1 }],
      };
    if (asked === 'GET /api/local-ai/loaded')
      return say.loaded.map((name) => ({
        ...{ provider: 'ollama', model: name, bytes: 1 },
      }));
    if (asked === 'GET /api/local-ai/jobs') return say.jobs;
    if (asked.startsWith('GET /api/local-ai/runtime/'))
      return { installed: false, macLocation: SECRET };
    if (asked === 'GET /api/mind/status') return say.mind;
    if (asked === 'GET /api/settings') return { values, dataDir: SECRET };
    if (asked === 'GET /api/meta') return { background: !say.isPaused };
    if (asked === 'GET /api/models/choices')
      return {
        models: [model('ollama', 'small:latest', 'device'), LARGE],
        more: [],
        usual: { ask: null, suggest: null, connect: null },
      };
    return { ok: true };
  };
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const asked = `${request.method} ${request.url}`;
    heard.push({ asked, body: text ? JSON.parse(text) : null });
    const no = say.no.get(asked);
    response.writeHead(no?.status ?? 200);
    response.end(JSON.stringify(no ? { error: no.error } : usual(asked)));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const folder = mkdtempSync(join(tmpdir(), 'local-models-'));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true });
  });
  const { port } = server.address() as AddressInfo;
  const engine = {
    ...{ origin: `http://127.0.0.1:${port}`, secret: SECRET },
    ...{ contract: nativeContract, version: '0.7.0' },
  };
  const now = {
    engine: engine as typeof engine | null,
    ...{ files: true, clicked: true, behind: false, isThere: true, says: true },
    during: () => {},
    deletions: [] as Deletion[],
    yes: [] as Yes[],
    chosen: null as { provider: string; model: string } | null,
    changes: 0,
  };
  const file = join(folder, 'model-downloads.json');
  const table = localModelsTable({
    engine: () => now.engine,
    project: async () => '11111111-1111-4111-8111-111111111111',
    maySend: () => now.files,
    changed: () => void (now.changes += 1),
    chosen: () => now.chosen,
    async askDelete(question) {
      now.deletions.push(question);
      now.during();
      return now.says;
    },
    async askYes(question) {
      now.yes.push(question);
      now.during();
      return now.says;
    },
    downloads: new KeptDownloads(file),
  });
  const page: Page = { project: null, isCurrent: () => now.isThere };
  const own = createOwnCalls([table], () => true);
  const call = async (name: string, values: unknown = {}) => {
    const answer = await own(`localModels.${name}`, values, {
      view: 'settings',
      isBehind: () => now.behind,
      wasClicked: () => now.clicked,
      page,
    });
    return answer.ok ? (answer.value as any) : answer.why;
  };
  const sent = () => heard.filter(({ asked }) => !asked.startsWith('GET '));
  return { call, file, heard, now, say, sent, table };
}
