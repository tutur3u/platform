import assert from 'node:assert/strict';
import { test } from 'node:test';
import { END_SAVE_GAP, fixture, TAB_TOPIC } from './channel-end-flush-fixture';
import { FINAL_SAVE_ATTEMPTS, FINAL_SAVE_WINDOW_MS } from './channel-room-do';

test('the last editor leaving saves the final content to the workspace Document within seconds', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' and owners');
    await f.runFor(2_000);
    assert.equal(f.platform.docsRead(), 'Agenda and owners');
    // The meeting's last words; a moment later the host ends the meeting.
    f.advance(1_000);
    f.type(socket, ': ship Friday');
    await f.runFor(1_500);
    assert.equal(f.platform.docsRead(), 'Agenda and owners');
    f.leave(socket);
    await f.runFor(2_000);
    assert.equal(f.platform.docsRead(), 'Agenda and owners: ship Friday');
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('backup failures while the meeting ran do not delay the save at the end', async () => {
  const f = fixture();
  try {
    const socket = f.editor(600);
    f.platform.down = true;
    f.type(socket, ' draft');
    // Four failed checkpoints back off to a minute between attempts.
    await f.runFor(150_000);
    assert.ok(f.platform.requests >= 4);
    f.platform.down = false;
    f.type(socket, ' final');
    f.leave(socket);
    await f.runFor(2_000);
    assert.equal(f.platform.docsRead(), 'Agenda draft final');
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
  } finally {
    f.close();
  }
});

test('Docs opened right after the meeting ends shows the final content, and its autosave keeps it', async () => {
  const f = fixture();
  try {
    const host = f.editor();
    const guest = f.editor();
    f.type(host, ' notes');
    await f.runFor(2_000);
    f.advance(500);
    f.type(guest, ' and decisions');
    f.leave(guest);
    f.type(host, ' signed off');
    f.leave(host);
    // Someone opens the meeting's Document in Docs two seconds later.
    await f.runFor(2_000);
    assert.equal(
      f.platform.docsRead(),
      'Agenda notes and decisions signed off'
    );
    f.platform.docsAutosave();
    await f.runFor(3_600_000);
    assert.equal(
      f.platform.docsRead(),
      'Agenda notes and decisions signed off'
    );
    assert.equal(f.platform.conflicts, 0);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('a save failing as the last editor closes is retried as the final save at once', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' first');
    f.platform.down = true;
    // The runtime may still list the closing socket until this alarm ends.
    f.platform.during = () => f.leave(socket, true);
    await f.runFor(1_000, () => {
      f.sockets.splice(0);
      f.platform.down = false;
    });
    assert.equal(f.platform.docsRead(), 'Agenda first');
    assert.equal(f.platform.requests, 2);
  } finally {
    f.close();
  }
});

test("a save failing as the last editor's ticket lapses is retried as the final save at once", async () => {
  const f = fixture();
  try {
    const socket = f.editor(2);
    f.type(socket, ' first');
    f.platform.down = true;
    // An ended meeting refuses ticket refreshes; this one lapses mid-save.
    f.platform.during = () => f.advance(2_000);
    await f.runFor(1_000);
    f.platform.down = false;
    await f.runFor(1_000);
    assert.equal(f.platform.docsRead(), 'Agenda first');
    assert.equal(f.platform.requests, 2);
  } finally {
    f.close();
  }
});

test('editors joining and leaving without new content spend no saves', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    f.leave(socket);
    await f.runFor(2_000);
    const requests = f.platform.requests;
    for (let i = 0; i < 20; i++) {
      f.leave(f.editor());
      await f.runFor(1_000);
    }
    assert.equal(f.platform.requests, requests);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('twenty leave and rejoin cycles with new content keep end saves apart and end with no alarm', async () => {
  const f = fixture();
  try {
    const closes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const socket = await f.join();
      f.type(socket, ` ${i}`);
      await f.flush();
      const before = f.setAlarms();
      f.leave(socket);
      await f.flush();
      closes.push(f.setAlarms() - before);
      await f.runFor(500);
    }
    await f.runFor(10_000);
    assert.ok(closes.every((count) => count <= 1));
    const { times } = f.platform;
    assert.ok(times.length <= 20);
    for (let i = 1; i < times.length; i++)
      assert.ok(times[i]! - times[i - 1]! >= END_SAVE_GAP);
    assert.match(f.platform.docsRead(), / 0 1 2 .* 18 19$/);
    assert.equal(f.values.get('metadata').checkpointStatus, 'saved');
    assert.equal(f.values.get('metadata').checkpointRetry, undefined);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('while the platform fails, twenty rejoins cannot add final-save attempts', async () => {
  const f = fixture();
  try {
    f.platform.down = true;
    for (let i = 0; i < 20; i++) {
      const socket = await f.join();
      f.type(socket, ` ${i}`);
      f.leave(socket);
      await f.runFor(500);
    }
    await f.runFor(FINAL_SAVE_WINDOW_MS + 60_000);
    assert.equal(f.platform.requests, FINAL_SAVE_ATTEMPTS);
    assert.equal(f.values.get('metadata').checkpointStatus, 'unsaved');
    assert.equal(f.alarmAt(), null);
    // The room keeps the content; an editor back in the room saves it.
    f.platform.down = false;
    const socket = await f.join();
    f.type(socket, ' back');
    await f.runFor(120_000);
    assert.match(f.platform.docsRead(), / 19 back$/);
    assert.equal(f.values.get('metadata').checkpointRetry, undefined);
  } finally {
    f.close();
  }
});

test('the end-save gap holds across an eviction', async () => {
  const f = fixture();
  try {
    let stored: number | undefined;
    // The runtime may evict the room while the request is in flight.
    f.platform.during = () => {
      stored = f.values.get('metadata').endSaveAt;
    };
    const first = await f.join();
    f.type(first, ' one');
    f.leave(first);
    await f.runFor(100);
    assert.equal(f.platform.requests, 1);
    assert.equal(stored, f.platform.times[0]);
    await f.restart();
    const second = await f.join();
    f.type(second, ' two');
    f.leave(second);
    await f.runFor(END_SAVE_GAP - 200);
    assert.equal(f.platform.requests, 1);
    await f.runFor(1_000);
    assert.equal(f.platform.requests, 2);
    assert.equal(f.platform.docsRead(), 'Agenda one two');
  } finally {
    f.close();
  }
});

test('a viewer leaving after the end save arms no alarm and spends no save', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    f.leave(socket);
    await f.runFor(2_000);
    const requests = f.platform.requests;
    const viewer = f.editor(60, 'viewer');
    const alarms = f.setAlarms();
    f.leave(viewer);
    await f.runFor(60_000);
    assert.equal(f.setAlarms(), alarms);
    assert.equal(f.platform.requests, requests);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('a closed editor socket the runtime still lists does not hold back the end save', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    await f.runFor(1_500);
    assert.equal(f.platform.requests, 1);
    f.type(socket, ' and closed');
    f.leave(socket, true);
    await f.runFor(END_SAVE_GAP);
    assert.equal(f.platform.docsRead(), 'Agenda saved and closed');
    await f.runFor(120_000);
    assert.equal(f.platform.requests, 2);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('an editor rejoining after the end save spends no save without new content', async () => {
  const f = fixture();
  try {
    const socket = f.editor();
    f.type(socket, ' saved');
    f.leave(socket);
    await f.runFor(2_000);
    for (let i = 0; i < 5; i++) {
      f.leave(await f.join());
      await f.runFor(1_000);
    }
    assert.equal(f.platform.requests, 1);
    assert.equal(f.alarmAt(), null);
  } finally {
    f.close();
  }
});

test('a tab room arms no alarm when its last editor leaves', async () => {
  const f = fixture(TAB_TOPIC);
  try {
    const socket = f.editor();
    f.type(socket, ' tab notes');
    await f.flush();
    const alarms = f.setAlarms();
    f.leave(socket);
    await f.flush();
    assert.equal(f.setAlarms(), alarms);
    await f.runFor(120_000);
    assert.equal(f.platform.requests, 0);
  } finally {
    f.close();
  }
});
