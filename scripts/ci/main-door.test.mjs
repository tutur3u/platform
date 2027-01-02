import assert from 'node:assert/strict';
import test from 'node:test';
import { close, open, watch } from './main-door.mjs';
import { DOOR_HISTORY, doorState } from './main-door-rules.mjs';

const start = Date.parse('2027-01-03T06:00:00Z');
const MINUTE = 60_000;
const iso = (minutes) => new Date(start + minutes * MINUTE).toISOString();
const sha = (letter) => letter.repeat(40);
const closing = (at, minutes, extra = {}) => ({
  oid: sha('d'),
  committedDate: iso(at),
  message: JSON.stringify({
    until: iso(at + minutes),
    by: 'Releases',
    reason: 'web release',
    ...extra,
  }),
});
const opening = (at) => ({
  oid: sha('e'),
  committedDate: iso(at),
  message: '{"opened":true}',
});
// Markers are written oldest first here and read newest first.
const state = (at, ...markers) =>
  doorState(markers.reverse(), start + at * MINUTE);

test('the door opens by the clock, after 45 minutes at the latest', () => {
  assert.equal(state(0).door, null);
  assert.deepEqual(state(1, closing(0, 5)).door, {
    oid: sha('d'),
    until: '2027-01-03T06:05:00Z',
    by: 'Releases',
    reason: 'web release',
  });
  assert.equal(state(5, closing(0, 5)).door, null);
  assert.ok(state(44, closing(0, 600)).door);
  assert.equal(state(45, closing(0, 600)).door, null);
});

test('opening ends a stop, and a second closing never extends it', () => {
  assert.equal(state(2, closing(0, 20), opening(1)).door, null);
  assert.equal(state(2, closing(0, 20), closing(1, 40)).door, null);
  assert.equal(state(21, closing(0, 20), closing(1, 40)).door, null);
});

test('main stays open for 15 minutes after a stop', () => {
  assert.equal(state(21, closing(0, 5), closing(19, 5)).door, null);
  assert.ok(state(21, closing(0, 5), closing(20, 5)).door);
});

test('main is closed for at most 75 minutes in 24 hours', () => {
  const stops = [closing(0, 45), closing(60, 45)];
  const late = state(89, ...stops);
  assert.equal(late.door.until, '2027-01-03T07:30:00Z');
  assert.equal(late.usedMinutes, 74);
  assert.equal(state(90, ...stops).door, null);
  assert.equal(state(121, ...stops, closing(120, 10)).door, null);
  assert.ok(state(1501, ...stops, closing(1500, 45)).door);
});

test('a bad, future or flooded log never closes main', () => {
  for (const message of ['', 'x', 'null', '{}', '{"until":"later"}'])
    assert.equal(state(1, { ...closing(0, 5), message }).door, null, message);
  for (const extra of [{ by: '' }, { reason: 'a\nb' }, { reason: null }])
    assert.equal(state(1, closing(0, 5, extra)).door, null);
  assert.equal(state(1, closing(2, 5)).door, null);
  const many = (at) =>
    Array.from({ length: DOOR_HISTORY - 1 }, () => opening(at));
  assert.equal(state(1, ...many(-100), closing(0, 5)).door, null);
  assert.ok(state(1, ...many(-3000), closing(0, 5)).door);
});

// A small stand-in for GitHub's side of the door.
function createWorld({ acknowledges = true, required = true } = {}) {
  const world = { now: start, log: [], main: sha('1'), verdicts: [] };
  let acknowledged = false;
  const clock = () => world.now;
  const wait = async (ms) => {
    world.now += ms;
    acknowledged = acknowledges;
    const { door } = doorState(world.log, world.now);
    for (const verdict of world.verdicts)
      if (!verdict.stuck) verdict.state = door ? 'PENDING' : 'SUCCESS';
  };
  const api = (args, input) => {
    if (args[0] === 'graphql')
      return {
        data: {
          repository: {
            main: { target: { oid: world.main } },
            door: world.log.length > 0 && {
              target: {
                oid: world.log[0].oid,
                status: acknowledged ? { context: { state: 'SUCCESS' } } : null,
                history: { nodes: world.log },
              },
            },
            mergeQueue: {
              entries: {
                nodes: world.verdicts.map((context) => ({
                  headCommit: { status: { context } },
                })),
              },
            },
          },
        },
      };
    if (args[0].includes('/rules/'))
      return [
        {
          type: 'required_status_checks',
          parameters: {
            required_status_checks: required
              ? [{ context: 'Merge verdict', integration_id: 15368 }]
              : [{ context: 'Merge verdict', integration_id: null }],
          },
        },
      ];
    if (args[2]?.endsWith('/git/commits')) {
      world.created = {
        oid: String(world.log.length + 1).repeat(40),
        message: input.message,
        committedDate: new Date(world.now).toISOString(),
      };
      assert.deepEqual(
        input.parents,
        world.log.slice(0, 1).map((m) => m.oid)
      );
      return { sha: world.created.oid };
    }
    if (['POST', 'PATCH'].includes(args[1])) {
      assert.equal(args[1], world.log.length > 0 ? 'PATCH' : 'POST');
      world.log.unshift(world.created);
      acknowledged = false;
      return null;
    }
    return { tree: { sha: sha('f') } };
  };
  return { world, tools: { api, clock, wait, log: () => {} } };
}
const request = { minutes: '20', by: 'Releases', reason: 'web release' };

test('closing prints main only once nothing can land', async () => {
  const { tools, world } = createWorld();
  world.verdicts.push({ state: 'SUCCESS' });
  assert.equal((await close(request, tools)).main, sha('1'));
  assert.ok(world.now - start >= 90_000);
  await assert.rejects(close(request, tools), /Already: Main is closed/u);
});

test('opening works at any time, and closing again has to wait', async () => {
  const { tools, world } = createWorld();
  await close(request, tools);
  open(tools);
  assert.equal(doorState(world.log, world.now).door, null);
  await assert.rejects(close(request, tools), /stays open until/u);
  world.now += 15 * MINUTE;
  await close(request, tools);
});

test('closing names no commit when GitHub does not confirm it', async () => {
  for (const change of [{ acknowledges: false }, {}]) {
    const { tools, world } = createWorld(change);
    world.verdicts.push({ state: 'SUCCESS', stuck: true });
    await assert.rejects(close(request, tools), /Not confirmed/u);
  }
});

test('closing refuses a bad request, a full day and a rule that is not in force', async () => {
  for (const change of [
    { minutes: '0' },
    { minutes: '46' },
    { minutes: undefined },
    { reason: undefined },
    { by: '' },
  ])
    await assert.rejects(close({ ...request, ...change }, createWorld().tools));
  await assert.rejects(
    close(request, createWorld({ required: false }).tools),
    /does not require/u
  );
  const { tools, world } = createWorld();
  world.log = [closing(-120, 45), closing(-200, 20)];
  await assert.rejects(close(request, tools), /65 of 75 minutes/u);
});

test('watching fails when entries are still held after the end', async () => {
  const { tools, world } = createWorld();
  await close(request, tools);
  world.verdicts.push({ state: 'PENDING' });
  await watch(tools);
  Object.assign(world.verdicts[0], {
    stuck: true,
    description: 'Main is closed until then',
  });
  await assert.rejects(watch(tools), /still held/u);
});
