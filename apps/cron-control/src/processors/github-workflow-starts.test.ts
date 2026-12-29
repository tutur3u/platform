import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { dispatchScheduledJobs } from '../dispatch';
import { CRON_JOBS } from '../jobs';
import { LedgerCore, localLedger, memoryLedgerStore } from '../ledger';
import {
  CALLS,
  githubRequest,
  hasWorkflowStartToken,
  latestSlot,
  selectedStarts,
  WORKFLOW_STARTS,
  startWorkflows,
  WORKFLOW_STARTS_JOB,
} from './github-workflow-starts';
import type { ProcessorContext } from './types';

const TOKEN = `github_pat_${'x'.repeat(40)}`;
const SWEEP = 'security-review-sweep.yaml';
const SCAN = 'security-scan.yaml';
const BASE = 'https://api.github.com/repos/tutur3u/platform/actions/workflows/';
const src = resolve(import.meta.dirname, '..');
const workflows = resolve(src, '../../../.github/workflows');

interface Run {
  created_at: string;
  event: string;
  head_branch: string;
}

function world(names = SWEEP) {
  const state = {
    env: {
      CRON_CONTROL_ENABLED_JOBS: WORKFLOW_STARTS_JOB,
      GITHUB_WORKFLOW_STARTS: names,
      GITHUB_WORKFLOW_START_TOKEN: TOKEN,
    } as Record<string, string>,
    listStatus: 200,
    now: Date.parse('2026-12-30T07:30:00Z'),
    runs: [] as Run[],
    start: () => Promise.resolve(new Response('{"workflow_run_id":1}')),
    total: undefined as number | undefined,
  };
  const starts: { body: unknown; url: string }[] = [];
  const reads: string[] = [];
  const core = new LedgerCore(memoryLedgerStore().store);
  const fetcher = (async (input: URL | string, init?: RequestInit) => {
    const url = String(input);
    expect(url.startsWith(BASE)).toBe(true);
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      `Bearer ${TOKEN}`
    );
    expect(init?.redirect).toBe('manual');
    if (init?.method === 'POST') {
      expect(url).toMatch(/\/dispatches$/);
      starts.push({ body: JSON.parse(String(init.body)), url });
      // The slot is already on record when GitHub is asked.
      expect(core.pendingWork(WORKFLOW_STARTS_JOB).length).toBeGreaterThan(0);
      return state.start();
    }
    reads.push(url);
    const event = new URL(url).searchParams.get('event');
    const runs = state.runs.filter((run) => run.event === event);
    return Response.json(
      { total_count: state.total ?? runs.length, workflow_runs: runs },
      { status: state.listStatus }
    );
  }) as typeof fetch;
  async function tick(minutes = 0) {
    state.now += minutes * 60_000;
    return dispatchScheduledJobs('*/5 * * * *', state.now, state.env, {
      fetch: fetcher,
      ledger: () => localLedger(core),
      now: () => state.now,
      sleep: async () => {},
    });
  }
  /** The stored marks without the workflow name. */
  const marks = () =>
    core.pendingWork(WORKFLOW_STARTS_JOB).map((mark) => mark.split('@')[1]);
  return { core, marks, reads, starts, state, tick };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

test('starts a due workflow once per slot, on main, with exact inputs', async () => {
  const { marks, reads, starts, tick } = world();
  expect(await tick()).toMatchObject([{ outcome: 'ok', detail: { asked: 1 } }]);
  expect(starts).toEqual([
    { body: { ref: 'main' }, url: `${BASE}${SWEEP}/dispatches` },
  ]);
  expect(reads).toEqual([
    `${BASE}${SWEEP}/runs?branch=main&event=schedule&created=%3E%3D2026-12-30T07%3A30%3A00Z&per_page=5`,
    `${BASE}${SWEEP}/runs?branch=main&event=workflow_dispatch&created=%3E%3D2026-12-30T07%3A30%3A00Z&per_page=5`,
  ]);
  expect(marks()).toEqual(['2026-12-30T07:30:00Z started 1']);
  for (let i = 0; i < 11; i++) await tick(5);
  expect([starts.length, reads.length]).toEqual([1, 2]);
  await tick(5);
  expect(starts).toHaveLength(2);
});

test.each(['schedule', 'workflow_dispatch'])(
  'a run from %s in this slot means no start',
  async (event) => {
    const { starts, state, tick } = world();
    state.runs = [
      { created_at: '2026-12-30T07:30:00Z', event, head_branch: 'main' },
    ];
    expect(await tick()).toMatchObject([{ detail: { present: 1 } }]);
    await tick(5);
    expect(starts).toHaveLength(0);
  }
);

test('an unreadable or unproven run list starts nothing, then recovers', async () => {
  const { marks, starts, state, tick } = world();
  state.listStatus = 503;
  expect(await tick()).toMatchObject([{ outcome: 'degraded' }]);
  state.listStatus = 200;
  // GitHub counts a run, but none that belongs to this slot is shown.
  state.runs = [
    {
      created_at: '2026-12-30T07:29:59Z',
      event: 'schedule',
      head_branch: 'main',
    },
    {
      created_at: '2026-12-30T07:31:00Z',
      event: 'schedule',
      head_branch: 'other',
    },
  ];
  await tick(5);
  expect(starts).toHaveLength(0);
  state.runs = [];
  await tick(5);
  expect(starts).toHaveLength(1);
  expect(marks()).toEqual([
    '2026-12-30T07:30:00Z unread 503',
    '2026-12-30T07:30:00Z unread incomplete',
    '2026-12-30T07:30:00Z started 1',
  ]);
});

const answer = (status: number) => () =>
  Promise.resolve(new Response(null, { status }));

test.each([
  ['no-answer', () => Promise.reject(new TypeError('network'))],
  ['302', answer(302)],
  ['408', answer(408)],
  ['409', answer(409)],
  ['502', answer(502)],
])(
  '%s to a start: only looked for, never asked again',
  async (reason, start) => {
    const { marks, reads, starts, state, tick } = world();
    state.start = start;
    expect(await tick()).toMatchObject([{ detail: { unclear: 1 } }]);
    const slot = '2026-12-30T07:30:00Z';
    expect(marks()).toEqual([`${slot} asking`, `${slot} uncertain ${reason}`]);
    await tick(5);
    expect([starts.length, reads.length]).toEqual([1, 4]);
    state.runs = [
      {
        created_at: '2026-12-30T07:30:02Z',
        event: 'workflow_dispatch',
        head_branch: 'main',
      },
    ];
    expect(await tick(5)).toMatchObject([{ detail: { present: 1 } }]);
    for (let i = 0; i < 9; i++) await tick(5);
    expect([starts.length, reads.length]).toEqual([1, 6]);
    expect(marks()).toContain(`${slot} uncertain ${reason}`);
    expect(marks()).toContain(`${slot} present`);
  }
);

test('a run that died while asking is never followed by a second start', async () => {
  const { core, marks, starts, tick } = world();
  core.addPendingWork(WORKFLOW_STARTS_JOB, [
    `${SWEEP}@2026-12-30T07:30:00Z asking`,
  ]);
  for (let i = 0; i < 3; i++) await tick(5);
  expect(starts).toHaveLength(0);
  expect(marks()).toContain('2026-12-30T07:30:00Z uncertain interrupted');
});

test.each([401, 403, 404, 422, 429])(
  'a clear refusal (%i) is tried three times per slot, with its reason kept',
  async (status) => {
    const { core, marks, starts, state, tick } = world();
    state.start = answer(status);
    for (let i = 0; i < 11; i++) await tick(i ? 5 : 0);
    expect(starts).toHaveLength(3);
    expect(marks()).toEqual(
      [1, 2, 3].map(
        (n) => `2026-12-30T07:30:00Z refused ${status} attempt ${n}`
      )
    );
    state.start = answer(204);
    await tick(10);
    expect(starts).toHaveLength(4);
    expect(core.status()[WORKFLOW_STARTS_JOB]?.stopped).toBe(false);
  }
);

test('hours of trouble at GitHub never stop the job for the others', async () => {
  const { core, starts, state, tick } = world(`${SWEEP},security-scan.yaml`);
  state.listStatus = 500;
  for (let i = 0; i < 30; i++) await tick(5);
  expect(core.status()[WORKFLOW_STARTS_JOB]?.stopped).toBe(false);
  state.listStatus = 200;
  await tick(5);
  expect(starts).toHaveLength(2);
});

test('too little time left means the next tick starts it', async () => {
  const { marks, starts, state, tick } = world();
  const env = { ...state.env } as unknown as ProcessorContext['env'];
  const fetcher = vi.fn();
  const result = await startWorkflows({
    deadline: state.now + 19_000,
    env,
    fetch: fetcher as unknown as typeof fetch,
    fence: async () => true,
    now: () => state.now,
    pending: {
      add: async () => {},
      fail: async () => [],
      list: async () => [],
      quarantined: async () => [],
      settle: async () => {},
    },
    target: { secret: '', url: new URL('https://example.test') },
    userAgent: 'test',
  });
  expect(result.outcome).toBe('degraded');
  expect(fetcher).not.toHaveBeenCalled();
  await tick(5);
  expect([starts.length, marks().length]).toEqual([1, 1]);
});

test('a stop between the read and the start wins', async () => {
  const { core, starts, state, tick } = world();
  Object.defineProperty(state, 'runs', {
    get: () => {
      core.stop(WORKFLOW_STARTS_JOB, 'operator');
      return [];
    },
  });
  expect(await tick()).toMatchObject([{ outcome: 'stopped' }]);
  expect(starts).toHaveLength(0);
});

test('one failing workflow does not hold up another', async () => {
  const { starts, state, tick } = world(
    'security-scan.yaml,route-permissions.yaml'
  );
  let first = true;
  state.start = async () => {
    const status = first ? 502 : 204;
    first = false;
    return new Response(null, { status });
  };
  await tick();
  expect(starts.map(({ url }) => url)).toEqual([
    `${BASE}security-scan.yaml/dispatches`,
    `${BASE}route-permissions.yaml/dispatches`,
  ]);
});

test('marks stay for seven days', async () => {
  const { core, marks, tick } = world(`${SWEEP},security-scan.yaml`);
  for (let i = 0; i < 24 * 9; i++) await tick(60);
  // One mark an hour and one a day; the edge of the week may add one of each.
  expect(marks().length).toBeGreaterThanOrEqual(7 * 25);
  expect(marks().length).toBeLessThanOrEqual(7 * 25 + 2);
  expect(core.status()[WORKFLOW_STARTS_JOB]?.stopped).toBe(false);
});

test.each([
  ['the job is not switched on', { CRON_CONTROL_ENABLED_JOBS: '' }],
  ['there is no token', { GITHUB_WORKFLOW_START_TOKEN: '' }],
  [
    'the token is of another kind',
    { GITHUB_WORKFLOW_START_TOKEN: `ghp_${'x'.repeat(36)}` },
  ],
  ['no workflow is named', { GITHUB_WORKFLOW_STARTS: '' }],
  [
    'an unknown workflow is named',
    { GITHUB_WORKFLOW_STARTS: `${SWEEP},npm-hourly.yaml` },
  ],
])('nothing is asked or stored when %s', async (_, change) => {
  const { marks, reads, starts, state, tick } = world();
  Object.assign(state.env, change);
  await tick();
  expect([reads, starts, marks()]).toEqual([[], [], []]);
});

test('the configuration on main leaves it off', () => {
  const config = readFileSync(join(src, '../cloudflare.config.ts'), 'utf8');
  expect(config).not.toMatch(/github-workflow-starts|GITHUB_WORKFLOW_START/);
  expect(selectedStarts(undefined)).toEqual([]);
  expect(hasWorkflowStartToken({})).toBe(false);
});

test('the newest slot at or before now', () => {
  const scan = WORKFLOW_STARTS.find((s) => s.file === SCAN)!;
  const at = (text: string) =>
    new Date(latestSlot(scan, Date.parse(text))).toISOString();
  expect(at('2026-12-30T20:15:00Z')).toBe('2026-12-30T20:15:00.000Z');
  expect(at('2026-12-30T20:14:59Z')).toBe('2026-12-29T20:15:00.000Z');
});

test('a resume between the mark and the start leaves the slot closed', async () => {
  const { core, marks, starts, tick } = world();
  const add = core.addPendingWork.bind(core);
  vi.spyOn(core, 'addPendingWork').mockImplementation((job, items) => {
    add(job, items);
    if (items[0]?.endsWith(' asking')) core.resume(job);
  });
  expect(await tick()).toMatchObject([{ outcome: 'stopped' }]);
  await tick(5);
  expect(starts).toHaveLength(0);
  expect(marks()).toContain('2026-12-30T07:30:00Z uncertain interrupted');
});

test('every listed workflow has these times, a manual start and no release environment', () => {
  for (const start of WORKFLOW_STARTS) {
    const text = readFileSync(join(workflows, start.file), 'utf8');
    const crons = [...text.matchAll(/- cron: *['"]([^'"]+)['"]/g)];
    expect(crons.map((m) => m[1])).toEqual([
      `${start.minute} ${start.hours?.join() ?? '*'} * * *`,
    ]);
    expect(text).toMatch(/^ {2}workflow_dispatch:/m);
    expect(text).not.toMatch(/^\s+environment:/m);
  }
});

// GitHub cannot limit the key, so these three tests do. A new request, workflow
// or user of the key has to be added here, in a reviewed change.
test('every request the key can make', () => {
  const list = (file: string, event: string) =>
    `GET ${BASE}${file}/runs?branch=main&event=${event}&created=%3E%3D2026-12-28T02%3A00%3A00Z&per_page=5`;
  const monday = Date.parse('2026-12-28T02:00:00Z');
  const requests = WORKFLOW_STARTS.flatMap((start) =>
    CALLS.map((call) => {
      const { body, method, url } = githubRequest(start, monday, call);
      return `${method} ${url}${body ? ` ${body}` : ''}`;
    })
  );
  expect(requests).toEqual(
    [
      SWEEP,
      SCAN,
      'route-permissions.yaml',
      'desktop-staged-cleanup.yaml',
    ].flatMap((file) => [
      list(file, 'schedule'),
      list(file, 'workflow_dispatch'),
      `POST ${BASE}${file}/dispatches {"ref":"main"}`,
    ])
  );
  const job = CRON_JOBS.find(({ id }) => id === WORKFLOW_STARTS_JOB);
  expect(job).toMatchObject({ cron: '*/5 * * * *', overlap: 'claim-fenced' });
});

/** Ways in which [source] could send the key somewhere else. */
function leaks(source: string) {
  const count = (pattern: RegExp) => source.match(pattern)?.length ?? 0;
  const code = source.replace(/^\s*(\/\/|\/?\*).*$/gm, '');
  const inCode = (pattern: RegExp) => code.match(pattern)?.length ?? 0;
  return Object.entries({
    address: inCode(/\bAPI\b/g) !== 2 || count(/https?:/g) !== 1,
    calls: !source.includes(
      "export const CALLS = ['timer-runs', 'manual-runs', 'start'] as const;"
    ),
    fetch:
      inCode(/fetch/gi) !== 1 ||
      !source.includes('await context.fetch(request.url, {') ||
      !source.includes('const request = githubRequest(start, slot, call);') ||
      inCode(/\brequest\b/g) !== 4,
    imports:
      source.match(/^.*\b(import|require)\b.*$/gm)?.join() !==
      "import type { ProcessorContext, ProcessorResult } from './types';",
    key:
      inCode(/startToken\(/g) !== 3 ||
      inCode(/\btoken\b/g) !== 6 ||
      inCode(/GITHUB_WORKFLOW_START_TOKEN/g) !== 3 ||
      inCode(/Authorization/gi) !== 1 ||
      inCode(/context\.env\b/g) !== 2,
    methods: inCode(/method: /g) !== 3,
  })
    .filter(([, bad]) => bad)
    .map(([name]) => name);
}

test('the key stays in one file and one call', () => {
  const read = (file: string) => readFileSync(join(src, file), 'utf8');
  const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .filter((file) => read(file).includes('GITHUB_WORKFLOW_START_TOKEN'))
    .sort();
  expect(users).toEqual([
    'dispatch.ts',
    'processors/github-workflow-starts.ts',
    'processors/types.ts',
  ]);
  // The dispatcher asks only whether there is a key.
  const dispatch = read('dispatch.ts');
  expect(dispatch.match(/GITHUB_WORKFLOW_START_TOKEN/g)).toHaveLength(3);
  expect(dispatch).toContain(
    'if (!hasWorkflowStartToken({ GITHUB_WORKFLOW_START_TOKEN }))'
  );
  expect(leaks(read('processors/github-workflow-starts.ts'))).toEqual([]);
});

test.each([
  [
    'a cancel call built from the same address',
    (s: string) =>
      s.replace(
        "  if (call === 'start')\n",
        "  if (slot < 0) return { body: undefined, method: 'POST', url: `${API}/repos/x/actions/runs/1/cancel` };\n  if (call === 'start')\n"
      ),
  ],
  [
    'a fourth kind of call',
    (s: string) =>
      s.replace("'start'] as const", "'start', 'cancel'] as const"),
  ],
  [
    'another address at the fetch',
    (s: string) => s.replace('fetch(request.url,', "fetch(request.url + '/x',"),
  ],
  [
    'a second fetch',
    (s: string) => `${s}\nexport const more = () => fetch('/x');\n`,
  ],
  [
    'the key handed out',
    (s: string) =>
      s
        .replace('return startToken(env) !== null', 'return startToken(env)')
        .replace('function startToken', 'export function startToken')
        .concat('\nexport const key = startToken({});\n'),
  ],
])('the guard notices %s', (_, change) => {
  const source = readFileSync(
    join(src, 'processors/github-workflow-starts.ts'),
    'utf8'
  );
  expect(change(source)).not.toBe(source);
  expect(leaks(change(source))).not.toEqual([]);
});

test('the log names every call, and nothing holds the key', async () => {
  const slot = '2026-12-30T07:30:00Z';
  const lines = () =>
    [vi.mocked(console.log), vi.mocked(console.error)].flatMap((spy) =>
      spy.mock.calls
        .filter(([text]) => text === 'GitHub workflow call')
        .map(([, line]) => line)
    );
  const cases: [() => Promise<Response>, number | string][] = [
    [() => Promise.resolve(new Response('{"workflow_run_id":1}')), 200],
    [answer(403), 403],
    [() => Promise.resolve(new Response('not json')), 200],
    [() => Promise.reject(new TypeError(`bad header ${TOKEN}`)), 'no-answer'],
  ];
  for (const [start, status] of cases) {
    vi.mocked(console.log).mockClear();
    vi.mocked(console.error).mockClear();
    const { core, state, tick } = world();
    state.start = start;
    const results = await tick();
    expect(lines()).toEqual([
      { call: 'timer-runs', slot, status: 200, workflow: SWEEP },
      { call: 'manual-runs', slot, status: 200, workflow: SWEEP },
      { call: 'start', slot, status, workflow: SWEEP },
    ]);
    const everything = JSON.stringify([
      vi.mocked(console.log).mock.calls,
      vi.mocked(console.error).mock.calls,
      core.status(),
      results,
    ]);
    expect(everything).not.toContain(TOKEN);
  }
});
