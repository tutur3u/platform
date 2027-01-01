// The sleep probe on the local runtime: its guards, its end and its counting.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startCfViteWorker } from '../../../scripts/ci/cf-vite-worker.mjs';
import { createProbe } from './sleep-probe/client.mjs';
import {
  noteWorkers,
  PROBE_ROOT,
  removeProbe,
} from './sleep-probe/cloudflare.mjs';
import { runAlarms } from './sleep-probe/scenarios.mjs';
import { judge, parseTail, WORKER } from './sleep-probe/tail.mjs';

const SECRET = 'sleep-probe-fixture-only-secret-0000000000';
const REAL = '7d9f3c52-1b7e-4c0a-9a55-3f2d8c61e0b4';

describe('probe Worker', { concurrency: true }, () => {
  const until = Date.now() + 90_000;
  let server;
  before(async () => {
    process.env.SLEEP_PROBE_UNTIL = new Date(until).toISOString();
    server = await startCfViteWorker({
      mode: 'source',
      root: PROBE_ROOT,
      secrets: {
        CHAT_REALTIME_STOPPED: 'false',
        CHAT_REALTIME_TOKEN_SECRET: SECRET,
      },
    });
  });
  after(() => server?.close());

  test('has a name and rooms of its own', async () => {
    const namespaces = await server.durableObjectNamespaces();
    // The local dev server adds an object of its own.
    const rooms = namespaces
      .map((n) => n.class)
      .filter((n) => !n.startsWith('__'));
    assert.deepEqual(rooms.sort(), ['ProbeConversationRoom', 'ProbeInboxRoom']);
  });

  test('refuses a person who is not invented', async () => {
    const probe = createProbe(server.origin, SECRET);
    await assert.rejects(probe.connect('inbox', 0, { userId: REAL }));
    (await probe.connect('inbox', 0)).close();
  });

  test('refuses control calls without the key or for other rooms', async () => {
    const probe = createProbe(server.origin, SECRET);
    const url = `/probe/log?room=${probe.names.inbox}`;
    assert.equal((await server.fetch(url)).status, 401);
    const foreign = createProbe(server.origin, `${SECRET}-other`);
    await assert.rejects(foreign.erase('inbox'), /HTTP 401/u);
    probe.names.inbox = REAL;
    await assert.rejects(probe.erase('inbox'), /HTTP 403/u);
  });

  test('erases a room with its connections, data and alarm', async () => {
    const probe = createProbe(server.origin, SECRET);
    const client = await probe.connect('conversation', 0);
    assert.equal((await probe.log('conversation')).sockets, 1);
    const left = await probe.erase('conversation');
    assert.deepEqual(left, { alarm: null, tables: 0 });
    // The local runtime ends the connection itself about ten seconds later.
    await client.next((frame) => frame.t === 'stopped', 3_000);
    assert.equal((await client.closed).code, 4503);
  });

  test('counts announcements, alarms and lost connections', async () => {
    const run = await runAlarms(server.origin, SECRET, { size: 60 });
    assert.equal(run.closed, 0);
    assert.equal(run.missing, 0);
    // 45 changes at 20 in ten seconds need two more windows.
    assert.ok(run.alarms.length >= 2, `${run.alarms.length} alarms`);
  });

  test('ends by itself at its time', async () => {
    const probe = createProbe(server.origin, SECRET);
    const lifetime = Math.ceil((until - Date.now()) / 1000) + 2;
    const client = await probe.connect('conversation', 0, { lifetime });
    const { code, reason } = await client.closed;
    assert.deepEqual([code, reason], [4503, 'erased']);
    assert.ok(Date.now() >= until);
    await sleep(200);
    assert.equal((await server.fetch('/health')).status, 410);
    await assert.rejects(probe.connect('conversation', 1));
  });
});

describe('on Cloudflare', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'sleep-probe-test-'));
  after(() => rmSync(folder, { recursive: true }));
  const REAL_WORKER = 'tuturuuu-chat-realtime';

  function account(name, scripts, { rooms = [], removes = true } = {}) {
    const calls = [];
    const has = (id) => scripts.some((script) => script.id === id);
    const request = async (url, init) => {
      const { pathname } = new URL(url);
      const target = pathname.split('/workers')[1];
      calls.push(`${init.method ?? 'GET'} ${target}`);
      if (init.method === 'DELETE' && removes)
        scripts = scripts.filter(({ id }) => !target.endsWith(`/${id}`));
      if (target === '/scripts') return Response.json({ result: scripts });
      if (target === '/durable_objects/namespaces')
        return Response.json({ result: rooms });
      if (target.endsWith('/settings'))
        return new Response(null, { status: has(WORKER) ? 200 : 404 });
      return new Response(null, { status: 200 });
    };
    return {
      calls,
      options: {
        accountId: '0'.repeat(32),
        listFile: path.join(folder, name),
        request,
        token: 'fixture',
      },
      set: (next) => (scripts = next),
    };
  }
  const chat = { etag: 'a', id: REAL_WORKER };
  const web = { etag: 'b', id: 'tuturuuu-web' };
  const probe = { etag: 'c', id: WORKER };

  test('a taken name is refused before anything is written', async () => {
    const { calls, options } = account('taken', [chat, probe]);
    await assert.rejects(noteWorkers(options), /already there/u);
    assert.ok(calls.every((call) => call.startsWith('GET ')));
    assert.ok(!existsSync(options.listFile));
  });

  test('removal touches one Worker and finds the others unchanged', async () => {
    const { calls, options, set } = account('ok', [web, chat], {
      rooms: [{ script: REAL_WORKER }],
    });
    await noteWorkers(options);
    set([chat, probe, { ...web, etag: 'released' }]);
    assert.deepEqual(await removeProbe(options), [web.id]);
    assert.deepEqual(
      calls.filter((call) => !call.startsWith('GET ')),
      [`DELETE /scripts/${WORKER}`]
    );
  });

  test('removal fails when anything is left or another is missing', async () => {
    const left = account('left', [chat], { removes: false });
    await noteWorkers(left.options);
    left.set([chat, probe]);
    await assert.rejects(removeProbe(left.options), /still there/u);
    const rooms = account('rooms', [chat], { rooms: [{ script: WORKER }] });
    await noteWorkers(rooms.options);
    await assert.rejects(removeProbe(rooms.options), /still there/u);
    const gone = account('gone', [chat, web]);
    await noteWorkers(gone.options);
    gone.set([chat, probe]);
    await assert.rejects(removeProbe(gone.options), /not the same/u);
  });
});

test('judges alarms by the log', () => {
  const alarm = (index, cpuTime, outcome = 'ok') => ({
    cpuTime,
    entrypoint: 'ProbeInboxRoom',
    event: { scheduledTime: '2026-12-28T00:00:00.000Z' },
    eventTimestamp: 1_000_000 + index * 100,
    outcome,
  });
  const verdict = (events, extra) => {
    const alarms = events.map((e) => e.eventTimestamp);
    const run = { alarms, closed: 0, missing: 0, starts: 0, ...extra };
    const text = events.map((e) => JSON.stringify(e, null, 2)).join('\n');
    return judge(run, parseTail(`${text}\n`)).verdict;
  };
  const twenty = (cpu) => Array.from({ length: 20 }, (_, i) => alarm(i, cpu));
  assert.match(verdict(twenty(1)), /^DOES NOT MATTER/u);
  assert.match(verdict(twenty(9)), /^NO SHARED BUDGET/u);
  assert.match(verdict([...twenty(9), alarm(20, 70)]), /^TOO MUCH/u);
  assert.match(
    verdict([...twenty(9), alarm(20, 9, 'exceededCpu')]),
    /^SHARED BUDGET/u
  );
  assert.match(
    verdict([...twenty(9), alarm(20, 9, 'exception')]),
    /^UNCLEAR: an alarm ended/u
  );
  assert.match(verdict(twenty(9), { missing: 3 }), /^UNCLEAR/u);
  assert.match(verdict(twenty(undefined)), /^UNCLEAR: the log has no CPU/u);
  const lost = Array.from({ length: 21 }, (_, i) => 1_000_000 + i * 100);
  assert.match(verdict(twenty(9), { alarms: lost }), /^UNCLEAR: 20 of 21/u);
});
