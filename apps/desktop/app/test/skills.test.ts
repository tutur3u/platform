import { nativeContract } from '../src/main/engine/contract.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { skillsTable } from '../src/main/skills/table.ts';
import type { SkillList } from '../src/shared/skills.ts';

function setup() {
  const engine = {
    origin: 'http://localhost',
    secret: 'synthetic',
    contract: nativeContract,
  };
  const state = {
    same: true,
    open: true,
    current: true,
    project: 'one',
    engine: engine as {
      origin: string;
      secret: string;
      contract?: unknown;
      version?: string;
    } | null,
    allowed: async () => true,
    reply: () => ({
      revision: 'a'.repeat(32),
      builtinOff: [] as string[],
      entries: ['private'],
    }),
  };
  const requests: { url: string; body: unknown }[] = [];
  const table = skillsTable(
    {
      engine: () => state.engine,
      isOpen: () => state.open,
      turn: () => () => state.same,
      start: async () => assert.fail('unexpected start'),
      project: async () => state.project,
      maySend: () => state.allowed(),
    },
    () => {}
  );
  const calls = createOwnCalls([table], () => state.open);
  const page = { project: null, isCurrent: () => state.current };
  const ask = (name: string, value: object = {}, click = false) =>
    calls(name, value, { page, wasClicked: () => click });
  const list = async () => {
    const result = await ask('skills.list');
    assert.ok(result.ok);
    const data = result.value as SkillList;
    assert.deepEqual(Object.keys(data).sort(), ['off', 'ticket']);
    return { ticket: data.ticket, skill: 'meeting', enabled: false };
  };
  return {
    state,
    requests,
    ask,
    list,
    fetch: async (url: unknown, init?: RequestInit) => {
      requests.push({
        url: String(url),
        body: init?.body && JSON.parse(String(init.body)),
      });
      return Response.json(state.reply());
    },
  };
}

test('only a click with a current ticket changes a built-in, without returning library text', async (t) => {
  const h = setup();
  t.mock.method(globalThis, 'fetch', h.fetch);
  const body = await h.list();
  assert.equal((await h.ask('skills.set', body)).ok, false);
  for (const extra of [
    { skill: 'auto' },
    { enabled: 0 },
    { path: '/' },
    { ticket: 'bad' },
  ])
    assert.equal(
      (await h.ask('skills.set', { ...body, ...extra }, true)).ok,
      false
    );
  assert.equal(h.requests.length, 1);
  h.state.reply = () => ({
    revision: 'b'.repeat(32),
    builtinOff: ['meeting'],
    entries: ['private'],
  });
  const result = await h.ask('skills.set', body, true);
  assert.ok(result.ok);
  assert.deepEqual((result.value as SkillList).off, ['meeting']);
  assert.deepEqual(h.requests[1], {
    url: 'http://localhost/api/studio/builtin',
    body: { revision: 'a'.repeat(32), skill: 'meeting', enabled: false },
  });
  assert.equal((await h.ask('skills.set', body, true)).ok, false);
  assert.equal(h.requests.length, 2);
});

test('a stopped engine, extra fields and unknown switches fail closed', async (t) => {
  const h = setup();
  t.mock.method(globalThis, 'fetch', h.fetch);
  assert.equal((await h.ask('skills.list', { key: true })).ok, false);
  assert.equal(h.requests.length, 0);
  h.state.reply = () => ({
    revision: 'b'.repeat(32),
    builtinOff: ['other'],
    entries: [],
  });
  assert.equal((await h.ask('skills.list')).ok, false);
  h.state.engine = null;
  assert.equal((await h.ask('skills.list')).ok, false);
  assert.equal(h.requests.length, 1);
});

for (const change of [
  'account',
  'lock',
  'session',
  'page',
  'project',
  'permission',
]) {
  test('a change of ' + change + ' cancels the switch', async (t) => {
    const h = setup();
    t.mock.method(globalThis, 'fetch', h.fetch);
    const body = await h.list();
    if (change === 'project') h.state.project = 'two';
    h.state.allowed = async () => {
      if (change === 'lock') {
        setLocked(true);
        setLocked(false);
      }
      if (change === 'account') h.state.same = false;
      if (change === 'session')
        h.state.engine = { ...h.state.engine!, secret: 'new' };
      if (change === 'page') h.state.current = false;
      return change !== 'permission';
    };
    assert.equal((await h.ask('skills.set', body, true)).ok, false);
    assert.equal(h.requests.length, 1);
  });
}

test('a version alone or an incompatible contract cannot read switches', async (t) => {
  const h = setup();
  t.mock.method(globalThis, 'fetch', h.fetch);
  for (const contract of [undefined, { ...nativeContract, writeFormat: 24 }]) {
    h.state.engine = {
      origin: 'http://localhost',
      secret: 'synthetic',
      version: '0.7.0',
      contract,
    };
    assert.equal((await h.ask('skills.list')).ok, false);
  }
  assert.equal(h.requests.length, 0);
});

test('a lost contract cancels the switch before the write', async (t) => {
  const h = setup();
  t.mock.method(globalThis, 'fetch', h.fetch);
  const body = await h.list();
  h.state.allowed = async () => {
    h.state.engine = { ...h.state.engine!, contract: undefined };
    return true;
  };
  assert.equal((await h.ask('skills.set', body, true)).ok, false);
  assert.equal(h.requests.length, 1);
});

test('a replacement session cannot inherit a skill ticket', async (t) => {
  const h = setup();
  t.mock.method(globalThis, 'fetch', h.fetch);
  const body = await h.list();
  h.state.engine = { ...h.state.engine! };
  assert.equal((await h.ask('skills.set', body, true)).ok, false);
  assert.equal(h.requests.length, 1);
});
