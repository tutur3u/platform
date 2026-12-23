import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import type { LmStudioCommand } from '../src/local-ai/lms-command';
import type { LoadSettings } from '../src/local-ai/model-options';
import type { Fetch } from '../src/net/pinned-fetch';
import { memoryKeychain, temporaryHome } from './helpers';

export const MODEL = 'meta/muse-glimmer-1.5';
export type Answer = (body: Record<string, any>) => Response;

/** LM Studio as measured on 0.4.28: its lists, loads, refusals and streams. */
export function fakeStudio(options: { loaded?: number; max?: number; most?: number; answer?: Answer } = {}) {
  const state = { context: options.loaded, loads: [] as Record<string, unknown>[], unloads: 0, chats: [] as Record<string, any>[] };
  const load = (body: Record<string, any>) => {
    state.loads.push(body);
    if (options.most && body.context_length > options.most) return Response.json({ error: { type: 'model_load_failed',
      message: 'Failed to load model. Model loading was stopped due to insufficient system resources. Secret path /Users/a' } }, { status: 500 });
    state.context = body.context_length ?? 8_192;
    return Response.json({ instance_id: MODEL, status: 'loaded' });
  };
  const fetcher: Fetch = async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === '/api/v1/models') return Response.json({ models: [{
      key: MODEL, type: 'llm', format: 'gguf', size_bytes: 15_690_000_000, max_context_length: options.max ?? 1_048_576,
      capabilities: { reasoning: { allowed_options: ['low', 'medium', 'high', 'xhigh'], default: 'xhigh' } },
      loaded_instances: state.context ? [{ id: MODEL, config: { context_length: state.context } }] : [],
    }] });
    if (path === '/api/v1/models/load') return load(body);
    if (path === '/api/v1/models/unload') { state.unloads += 1; state.context = undefined; return Response.json({ instance_id: MODEL }); }
    if (path === '/v1/chat/completions') { state.chats.push(body); return (options.answer ?? (() => stream('Yes [1].')))(body); }
    return new Response('not found', { status: 404 });
  };
  const command: LmStudioCommand = {
    available: () => true,
    load: async (_model: string, settings: LoadSettings) => {
      const response = load({ context_length: settings.contextLength, gpu: settings.gpu, keep: settings.keepMinutes });
      if (!response.ok) throw new LumenError('local_memory', 502);
    },
    estimate: async () => ({ bytes: 20 * 1024 ** 3, allowed: true }),
  };
  return { state, fetcher, command };
}

export const sse = (...events: (object | string)[]) => new Response(events.map((event) => typeof event === 'string' ? event : `data: ${JSON.stringify(event)}\n\n`).join(''),
  { headers: { 'content-type': 'text/event-stream' } });
export const chunk = (delta: object, finish: string | null = null) => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });
const stream = (text: string) => sse(chunk({ role: 'assistant', content: text }), chunk({}, 'stop'), 'data: [DONE]\n\n');

export function openWith(fetcher: Fetch, cleanup: (() => void)[]) {
  const { home, cleanup: remove } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fetcher });
  cleanup.push(remove, app.close);
  return app;
}
