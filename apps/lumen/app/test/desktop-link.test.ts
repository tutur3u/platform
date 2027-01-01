// Background work in the desktop app and the link of LM Studio. Both programs are invented, and so are the records. Nothing leaves this process.
import { afterEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { embed } from '../src/embeddings/provider';
import { type AskLink, type LinkState, RunsHere } from '../src/local-ai/runs-here';
import { WorkTurn } from '../src/mind/desktop-work';
import type { MindStatus } from '../src/mind/types';
import type { Fetch } from '../src/net/pinned-fetch';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const MODEL = 'paper-boat', WORDS = '{"sorted":true}';
/** What LM Studio answers, in the parts of a stream. */
const studioSays = (content: string) => new Response(`${[{ delta: { role: 'assistant', content }, finish_reason: null }, { delta: {}, finish_reason: 'stop' }]
  .map((choice) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: MODEL, choices: [{ index: 0, ...choice }] })}\n\n`).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
type Program = 'ollama' | 'lmstudio';

/** The app with files to read and a yes to background work with this model. It may use the cloud. */
async function setup(provider: Program, link?: AskLink) {
  const data = temporaryHome(), files = temporaryHome();
  const turn = new WorkTurn();
  const state = { link, sent: [] as string[], loads: 0, isLoaded: true, reply: undefined as (() => Response) | undefined };
  const app = openApp(data.home, {
    keychain: memoryKeychain(), logsPath: ':memory:', autopilot: true, pauseBackground: true, workTurn: turn,
    localLink: async (port, signal) => { if (!state.link) throw new Error('no command'); return state.link(port, signal); },
    localFetch: async (input) => {
      const { pathname, port } = new URL(input instanceof Request ? input.url : input);
      if (port === '11434') {
        if (pathname === '/api/tags') return Response.json({ models: [{ name: MODEL, size: 1e9 }] });
        if (pathname === '/api/ps') return Response.json({ models: [{ name: MODEL, size: 1e9, context_length: 8_192 }] });
        if (pathname === '/api/show') return Response.json({ capabilities: ['completion'], details: { format: 'gguf' } });
        if (pathname === '/api/generate') return Response.json({ done: true });
      } else if (pathname === '/api/v1/models') {
        return Response.json({ models: [{ key: MODEL, type: 'llm', format: 'gguf', size_bytes: 1e9, max_context_length: 8_192, loaded_instances: state.isLoaded ? [{ id: MODEL, config: { context_length: 8_192 } }] : [] }] });
      } else if (pathname === '/v1/models') return Response.json({ data: [{ id: MODEL }] });
      else if (pathname.endsWith('/load')) { state.loads += 1; return Response.json({}, { status: 500 }); }
      if (!pathname.includes('chat')) return new Response('', { status: 404 });
      state.sent.push(port);
      const own = state.reply?.();
      if (own) return own;
      return pathname === '/api/chat' ? Response.json({ message: { content: WORDS }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 })
        : studioSays(WORDS);
    },
  });
  cleanup.push(data.cleanup, files.cleanup, app.close, () => turn.allow(0));
  const call = <T>(method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://lumen.test/api/${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } })) as Promise<T>;
  const choose = (id: Program) => call('PUT', 'settings', { values: { 'default.ask.provider': id, 'default.ask.model': MODEL } });
  await choose(provider);
  for (let at = 0; at < 4; at += 1) writeFileSync(join(files.home, `tide-${at}.md`), `# Tide ${at}\n\nHigh water at pier ${at} is at six. Call the harbour about it.`);
  await call('POST', 'mind/sources', { paths: [files.home] });
  await call('PUT', 'mind/settings', { running: true, ai: true });
  /** One pass that nobody asked for. */
  const pass = async () => { turn.allow(60); await app.mind.run(); return (await call<MindStatus>('GET', 'mind/status')).ai.lastError; };
  const ask = (more: object = {}) => app.generation.workspaceText({ provider: 'lmstudio', model: MODEL, system: 'Sort.', prompt: 'High water at the pier.', operation: 'process', background: true, ...more })
    .then(() => 'done', (error: { code?: string; message: string }) => error.code ?? error.message);
  return { app, state, call, choose, pass, ask };
}
const says = (state: LinkState): AskLink => async () => state;

describe('background work in a project that may use the cloud', () => {
  test('goes to LM Studio while its link is off', async () => {
    const { pass, state } = await setup('lmstudio', says('off'));
    await pass();
    expect(state.sent.length).toBeGreaterThan(0);
    expect(new Set(state.sent)).toEqual(new Set(['1234']));
  });

  test('sends nothing once the link was turned on after the yes', async () => {
    const kit = await setup('lmstudio', says('off'));
    kit.state.link = says('on');
    expect(await kit.pass()).toBe('local_link_on');
    expect(await kit.ask()).toBe('local_link_on');
    expect(kit.state.sent).toEqual([]);
  });

  test('sends nothing to a linked LM Studio that is chosen after a yes to Ollama', async () => {
    const kit = await setup('ollama', says('on'));
    await kit.pass();
    expect(kit.state.sent.length).toBeGreaterThan(0);
    expect(new Set(kit.state.sent)).toEqual(new Set(['11434']));
    kit.state.sent.length = 0;
    const other = await setup('ollama', says('on'));
    await other.choose('lmstudio');
    expect(await other.pass()).toBe('local_link_on');
    expect(other.state.sent).toEqual([]);
  });

  test.each<[string, AskLink | undefined]>([['says nothing clear', says('unknown')], ['has no command', undefined]])('sends nothing when LM Studio %s', async (_what, link) => {
    const kit = await setup('lmstudio', link);
    expect(await kit.pass()).toBe('local_link_unknown');
    expect(await kit.ask()).toBe('local_link_unknown');
    expect(kit.state.sent).toEqual([]);
  });

  test('sends no second try once the link is turned on after the first', async () => {
    const kit = await setup('lmstudio', says('off'));
    kit.state.reply = () => { kit.state.link = says('on'); return studioSays(''); };
    const format = { name: 'sorted', schema: { type: 'object', properties: {}, additionalProperties: false } };
    expect(await kit.ask({ format })).toBe('reply_stopped');
    expect(kit.state.sent).toHaveLength(1);
    // With the link off the same reply is asked for once more.
    const again = await setup('lmstudio', says('off'));
    again.state.reply = () => studioSays(again.state.sent.length > 1 ? WORDS : '');
    expect(await again.ask({ format })).toBe('done');
    expect(again.state.sent).toHaveLength(2);
  });

  test('does not even load a model of a linked LM Studio', async () => {
    const kit = await setup('lmstudio', says('on'));
    kit.state.isLoaded = false;
    expect(await kit.ask()).toBe('local_link_on');
    expect([kit.state.loads, kit.state.sent]).toEqual([0, []]);
  });

  test('sends nothing to an LM Studio on another computer, whose link nobody here can see', async () => {
    const kit = await setup('lmstudio', says('off'));
    kit.app.store.setSetting('local.lmstudio.baseURL', 'http://192.168.4.20:1234/v1');
    expect(await kit.ask()).toBe('local_link_unknown');
    expect(kit.state.sent).toEqual([]);
  });
});

test('what a person asks for goes on by the yes that was given for it', async () => {
  const kit = await setup('lmstudio', says('on'));
  expect(await kit.ask({ background: false })).toBe('done');
  expect(kit.state.sent).toHaveLength(1);
});

test('records for the search index need the same proof when nobody asked', async () => {
  const sent: string[] = [];
  const fetcher: Fetch = async (input) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (!pathname.includes('embed')) return Response.json({ models: [] });
    sent.push(pathname);
    return Response.json({ data: [{ index: 0, embedding: [1, 0.5] }] });
  };
  const config = { provider: 'lmstudio' as const, model: MODEL, baseURL: 'http://localhost:1234/v1', endpoint: 'http://localhost:1234/v1/embeddings' };
  const run = (link: LinkState, unasked: boolean) => embed(config, ['High water'], fetcher, undefined, undefined, undefined, undefined, new RunsHere(() => false, says(link), fetcher, undefined, true), unasked)
    .then(() => 'done', (error: { code: string }) => error.code);
  expect(await run('on', true)).toBe('local_link_on');
  expect(sent).toEqual([]);
  expect([await run('off', true), await run('on', false)]).toEqual(['done', 'done']);
  expect(sent).toHaveLength(2);
});

test('a page hears what the link was a moment ago', async () => {
  for (const link of ['on', 'off', 'unknown'] as const) {
    const { call } = await setup('lmstudio', says(link));
    expect(await call('GET', 'local-providers/lmstudio')).toMatchObject({ linkShown: link });
  }
});
