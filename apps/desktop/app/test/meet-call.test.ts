import assert from 'node:assert/strict';
import test from 'node:test';
import { meetCallLink, shareNotice } from '../src/main/meet-call.ts';

const code = '000000000-000000000-00000000';
const id = '00000000-0000-0000-0000-000000000000';

test('browser handoff keeps only the room on the current Meet host', () => {
  for (const prefix of [
    'https://meet.tuturuuu.com/r/',
    'https://meet.tuturuuu.com/vi/r/',
    'https://tuturuuu.com/meet/r/',
    'https://tuturuuu.com/meet/en/r/',
    'https://tuturuuu.com/vi/meet/r/',
  ]) {
    for (const room of [code, code.replaceAll('-', ''), id]) {
      const call = prefix + room;
      assert.equal(meetCallLink(call + '/?notes=1#private'), call);
    }
  }
});

test('no handoff outside a first-party Meet room', () => {
  for (const address of [
    'https://tuturuuu.com/meet/login',
    'https://tuturuuu.com/meet/e/example',
    'https://tuturuuu.com/chat/r/' + id,
    'https://meet.tuturuuu.com.example.org/r/' + id,
    'https://meet.tuturuuu.com:444/r/' + id,
    'https://user@meet.tuturuuu.com/r/' + id,
    'https://meet.tuturuuu.com/r/' + id + '/redirect',
    'https://meet.tuturuuu.com/r/' + id + '%2f',
    'https://meet.tuturuuu.com/r/bad',
    'http://meet.tuturuuu.com/r/' + id,
    'blob:https://meet.tuturuuu.com/r/' + id,
    'invalid',
  ])
    assert.equal(meetCallLink(address), null);
});

test('other Meet pages get information only, other sites get no prompt', () => {
  const record = 'https://meet.tuturuuu.com/personal/meetings/' + id;
  const room = 'https://meet.tuturuuu.com/r/' + code;
  const tasks = 'https://tuturuuu.com/tasks';
  assert.deepEqual(shareNotice(room, room), { link: room });
  assert.deepEqual(shareNotice(record, record), { link: null });
  assert.deepEqual(shareNotice(room, record), { link: null });
  assert.equal(shareNotice(tasks, tasks), null);
  assert.equal(shareNotice(room, tasks), null);
  assert.equal(shareNotice(room, 'https://tuturuuu.com/meet/r/' + code), null);
});
