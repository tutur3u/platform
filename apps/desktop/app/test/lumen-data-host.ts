import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, type TestContext } from 'node:test';
import { nativeContract } from '../src/main/engine/contract.ts';
import { createLumenData } from '../src/main/lumen-data/table.ts';
import type { Question } from '../src/main/lumen-data/work.ts';
import { archiveOf, ENTRIES } from './lumen-archive-help.ts';

/** An empty folder for each test, and the engine and the app around the calls. */
const root = mkdtempSync(join(tmpdir(), 'lumen-data-'));
after(() => rmSync(root, { recursive: true, force: true }));
export let folder = '';
let turn = 0;
beforeEach(() => {
  folder = join(root, String(turn++));
  mkdirSync(folder);
});

const ws = '11111111-1111-4111-8111-111111111111';
export const id = '22222222-2222-4222-8222-222222222222';
const project = { id, name: 'Example', workspaceId: ws };
const directory = {
  root: id,
  workspaces: [{ id: ws, name: 'Demo', projects: [project] }],
};
const dataset = {
  ...{ id: 'c1', recordIds: ['r1'], createdAt: [1], name: 'Notes', kind: 'x' },
  fields: [{ key: 'title', label: 'Title', type: 'text' }],
  records: [{ title: 'One' }],
};
export const EXPORT = {
  ...{ format: 'lumen-export', version: 1 },
  ...{ exportedAt: '2026-01-02T03:04:05.000Z', collections: [dataset] },
};
export const CONTENT = JSON.stringify(EXPORT);
const listOf = (times: number[]) => ({
  backups: times.map((createdAt) => ({ createdAt, size: 1, name: 'hidden' })),
});
const counted = { originals: 3_000, media: 0, records: 500 };
export const SPACE = {
  ...{ app: 'lumen', counting: false },
  count: { at: 1, bytes: 9_999, types: { ...counted, versions: 7, search: 8 } },
};
/** An answer of the engine that is not a yes. */
export class No {
  readonly status: number;
  readonly error: string;
  constructor(status: number, error: string) {
    this.status = status;
    this.error = error;
  }
}

export function fixture(t: TestContext) {
  const engine = {
    origin: 'https://example.invalid',
    secret: 'fake-secret',
    contract: nativeContract as unknown,
  };
  const state = {
    engine: engine as typeof engine | null,
    open: true,
    same: true,
    here: true,
    mayStart: true,
    maySend: true,
    yes: true,
    path: join(folder, 'Example.json') as string | null,
    times: [1_000],
    free: 1e12 as number | null,
    chosen: null as string[] | null,
    content: CONTENT,
    /** Runs when the app reaches this step, before it is answered. */
    at: {} as Record<string, () => unknown>,
  };
  const steps: string[] = [];
  const questions: Question[] = [];
  const told: { message: string; detail: string }[] = [];
  /** What was sent, read back. */
  const sent: { name: string; data: string; locale: string }[] = [];
  const step = async (name: string) => {
    steps.push(name);
    return state.at[name]?.();
  };
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, request: RequestInit) => {
      const path = new URL(url).pathname;
      const headers = new Headers(request.headers);
      assert.equal(
        headers.get('x-lumen-project'),
        path === '/api/workspaces' ? null : id
      );
      const name = `${request.method} ${path}`;
      if (name === 'POST /api/chat-files')
        sent.push(JSON.parse(String(request.body)));
      const own = await step(name);
      if (own instanceof No)
        return Response.json({ error: own.error }, { status: own.status });
      if (own instanceof Response) return own;
      if (own !== undefined) return Response.json(own);
      if (name === 'GET /api/workspaces') return Response.json(directory);
      if (name === 'GET /api/data/export')
        return Response.json({ fileName: 'hidden', content: state.content });
      if (name === 'GET /api/activity/storage') return Response.json(SPACE);
      if (name === 'GET /api/data/research-export')
        return new Response(archiveOf(ENTRIES));
      if (name === 'GET /api/backups')
        return Response.json(listOf(state.times));
      assert.equal(name, 'POST /api/backups');
      state.times = [...state.times, 9_000].slice(-5);
      return Response.json({ name: 'hidden' });
    }
  );
  const table = createLumenData({
    engine: () => state.engine,
    isOpen: () => state.open,
    async start(current = () => true) {
      await step('start');
      if (!state.mayStart || !current()) return false;
      state.engine = engine;
      return true;
    },
    turn: () => () => state.same,
    async project() {
      await step('project');
      return id;
    },
    async maySend() {
      await step('maySend');
      return state.maySend;
    },
    async ask(question) {
      questions.push(question);
      await step('ask');
      return state.yes;
    },
    async choose(name) {
      await step(`choose ${name.replace(/\d{4}-\d\d-\d\d/, 'DAY')}`);
      return state.path;
    },
    async free() {
      await step('free');
      return state.free;
    },
    async open() {
      await step('open');
      return state.chosen;
    },
    async tell(said) {
      told.push(said);
      await step('tell');
    },
    folder: join(folder, 'own'),
    language: 'en',
  });
  const isCurrent = () => state.here;
  const run = async (name: string, value: unknown = {}) => {
    const answer = await table.run(name, value, isCurrent, {
      isCurrent,
      project: null,
    });
    assert.ok(answer.ok);
    // No path, name of a file, key or word of the engine goes to a page.
    assert.doesNotMatch(
      JSON.stringify(answer),
      /hidden|fake|json|lumen-data-|Example/
    );
    return answer.value as { value: null } | { code: string };
  };
  return { engine, state, steps, questions, told, sent, run, table };
}
