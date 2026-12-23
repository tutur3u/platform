import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  createUserGroupSession,
  reconcileDetachedUserGroupSession,
} from './session-schedule';
import { privateClient } from './session-schedule-data';
import {
  groupId,
  slot,
  weekendClass,
  wsId,
  zone,
} from './session-schedule-fixture';
import { fillSeries } from './session-series-fill';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T09:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const document = (text: string) => ({
  content: [{ content: [{ text, type: 'text' }], type: 'paragraph' }],
  type: 'doc',
});
/** A note as the session window sends it. */
const note = (text: string) => ({
  description: text,
  descriptionJson: document(text),
});
const noNote = {
  description: null,
  descriptionJson: { content: [{ type: 'paragraph' }], type: 'doc' },
};

const LINKS = 'workspace_user_group_session_tag_links';
const TAGS = 'workspace_user_group_session_tags';
const FILES = 'workspace_user_group_session_files';

async function classWithNotes() {
  const db = await weekendClass();
  const idsOn = (day: string) => db.storedOn(day).map((row) => row.id);
  return {
    ...db,
    /** Stores what staff wrote for one day. */
    write: (
      day: string,
      {
        files,
        tags,
        text,
      }: Record<'files' | 'tags', string[]> & {
        text?: string;
      }
    ) => {
      const [row] = db.storedOn(day);
      if (!row) throw new Error(`no session on ${day}`);
      if (text) {
        row.description = text;
        row.description_json = document(text);
      }
      for (const name of tags) {
        if (!db.rows(TAGS).some((tag) => tag.id === name)) {
          db.rows(TAGS).push({ id: name, name, ws_id: wsId });
        }
        db.rows(LINKS).push({ session_id: row.id, tag_id: name, ws_id: wsId });
      }
      for (const name of files) {
        db.rows(FILES).push({
          id: `${row.id} ${name}`,
          name,
          session_id: row.id,
          storage_path: name,
          ws_id: wsId,
        });
      }
    },
    notes: () =>
      Object.fromEntries(
        db
          .sessions()
          .flatMap((row) => {
            if (!row.description) return [];
            expect(row.description_json).toEqual(document(row.description));
            return [[row.recurrence_instance_date, row.description]];
          })
          .sort()
      ),
    tagsOn: (day: string) =>
      db
        .rows(LINKS)
        .filter((link) => idsOn(day).includes(link.session_id as string))
        .map(
          (link) => db.rows(TAGS).find((tag) => tag.id === link.tag_id)?.name
        )
        .sort(),
    filesOn: (day: string) =>
      db
        .rows(FILES)
        .filter((file) => idsOn(day).includes(file.session_id as string))
        .map((file) => file.storage_path)
        .sort(),
  };
}
const nothing = { files: [], tags: [] };

describe('notes, tags and files after "this session and all after it"', () => {
  it('stay with their sessions when only the time changes', async () => {
    const db = await classWithNotes();
    db.write('2026-12-26', { files: ['quiz'], tags: ['Quiz'], text: 'Quiz' });
    db.write('2027-01-03', { files: ['own'], tags: ['Own'], text: 'Own' });
    await db.change('2026-12-26', slot('2026-12-26', '17:45'));

    expect(db.held()).toContain('01-03 17:45');
    expect(db.notes()).toEqual({ '2026-12-26': 'Quiz', '2027-01-03': 'Own' });
    expect(db.tagsOn('2026-12-26')).toEqual(['Quiz']);
    expect(db.filesOn('2026-12-26')).toEqual(['quiz']);
    expect(db.tagsOn('2027-01-02')).toEqual([]);
    expect(db.filesOn('2027-01-02')).toEqual([]);
    expect(db.tagsOn('2027-01-03')).toEqual(['Own']);
    expect(db.filesOn('2027-01-03')).toEqual(['own']);
  });

  it('put a changed note on sessions with the same note or none, and on new ones', async () => {
    const db = await classWithNotes();
    for (const day of ['2026-12-20', '2026-12-26', '2026-12-27']) {
      db.write(day, { ...nothing, text: 'Old' });
    }
    db.write('2027-01-03', { ...nothing, text: 'Own' });
    await db.change('2026-12-26', {
      ...note('New'),
      recurrence: { daysOfWeek: [0, 6], untilDate: '2027-01-16' },
    });

    expect(db.notes()).toEqual({
      '2026-12-20': 'Old',
      '2026-12-26': 'New',
      '2026-12-27': 'New',
      '2027-01-02': 'New',
      '2027-01-03': 'Own',
      '2027-01-09': 'New',
      '2027-01-10': 'New',
      '2027-01-16': 'New',
    });
  });

  it('take a removed note away only where it was the same', async () => {
    const db = await classWithNotes();
    db.write('2026-12-26', { ...nothing, text: 'Old' });
    db.write('2026-12-27', { ...nothing, text: 'Old' });
    db.write('2027-01-03', { ...nothing, text: 'Own' });
    await db.change('2026-12-26', noNote);
    expect(db.notes()).toEqual({ '2027-01-03': 'Own' });
  });

  it('do not spread when the window saves a note that nobody changed', async () => {
    const db = await classWithNotes();
    db.write('2026-12-26', { ...nothing, text: 'Old' });
    // As older notes are stored: only the text.
    db.on('2026-12-26').description_json = null;
    await db.change('2026-12-26', note('Old'));
    expect(db.notes()).toEqual({ '2026-12-26': 'Old' });
  });

  it('get what was added and lose what was removed, next to their own', async () => {
    const db = await classWithNotes();
    db.write('2026-12-26', { files: ['a'], tags: ['A', 'B'] });
    db.write('2027-01-03', { files: ['a', 'own'], tags: ['A', 'Own'] });
    await db.change('2026-12-26', {
      files: [{ storagePath: 'b' }],
      tagNames: ['B', 'New'],
    });

    expect(db.tagsOn('2026-12-26')).toEqual(['B', 'New']);
    expect(db.filesOn('2026-12-26')).toEqual(['b']);
    expect(db.tagsOn('2027-01-02')).toEqual(['New']);
    expect(db.filesOn('2027-01-02')).toEqual(['b']);
    expect(db.tagsOn('2027-01-03')).toEqual(['New', 'Own']);
    expect(db.filesOn('2027-01-03')).toEqual(['b', 'own']);
  });

  it('follow the chosen session to another weekday', async () => {
    const db = await classWithNotes();
    db.write('2026-12-26', { files: ['quiz'], tags: ['Quiz'], text: 'Quiz' });
    await db.change('2026-12-26', {
      ...slot('2026-12-28', '17:30'),
      recurrence: { daysOfWeek: [1], untilDate: '2027-01-10' },
    });

    expect(db.held().slice(2)).toEqual(['12-28 17:30', '01-04 17:30']);
    // The cancelled session keeps it as well.
    expect(db.notes()).toEqual({ '2026-12-26': 'Quiz', '2026-12-28': 'Quiz' });
    expect(db.tagsOn('2026-12-28')).toEqual(['Quiz']);
    expect(db.filesOn('2026-12-28')).toEqual(['quiz']);
  });

  it('stay with cancelled sessions that the schedule takes over', async () => {
    const db = await classWithNotes();
    db.write('2026-12-20', { files: ['quiz'], tags: ['Quiz'], text: 'Quiz' });
    db.write('2027-01-02', { files: ['own'], tags: ['Own'], text: 'Own' });
    await db.change('2026-12-26', slot('2026-12-26', '17:45'));
    await db.cancel('2026-12-26');
    await db.change('2026-12-20', {
      recurrence: { daysOfWeek: [0, 6], untilDate: '2027-01-10' },
    });

    expect(db.notes()).toEqual({ '2026-12-20': 'Quiz', '2027-01-02': 'Own' });
    expect(db.tagsOn('2027-01-02')).toEqual(['Own']);
    expect(db.filesOn('2027-01-02')).toEqual(['own']);
    expect(db.tagsOn('2027-01-03')).toEqual([]);
    // Restored later, it is at the time of the schedule.
    expect(db.storedOn('2027-01-02')).toMatchObject([
      { starts_at: slot('2027-01-02', '17:30').startsAt, status: 'cancelled' },
    ]);
  });

  it('stay when a single session brings its weekday back', async () => {
    const db = await classWithNotes();
    db.write('2027-01-02', { files: ['own'], tags: ['Own'], text: 'Own' });
    await db.move('2026-12-26', '2026-12-26', '17:45', [6]);
    const single = await createUserGroupSession({
      ...db.call,
      payload: {
        ...slot('2026-12-27', '17:45'),
        endTimezone: zone,
        groupId,
        startTimezone: zone,
      },
    });
    await reconcileDetachedUserGroupSession({
      ...db.call,
      payload: { mode: 'weekly' },
      sessionId: (single as { id: string }).id,
    });

    expect(db.on('2026-12-27').series_id).toBe(db.on('2026-12-26').series_id);
    expect(db.notes()).toEqual({ '2027-01-02': 'Own' });
    expect(db.tagsOn('2027-01-02')).toEqual(['Own']);
    expect(db.filesOn('2027-01-02')).toEqual(['own']);
  });

  it('stay when a colleague creates a missing session at the same moment', async () => {
    const db = await classWithNotes();
    db.write('2027-01-03', { ...nothing, text: 'Own' });
    const [series] = db.series();
    if (!series) throw new Error('no schedule');
    series.until_date = '2027-01-17';
    db.beforeNextWrite(() =>
      db.sessions().push({
        ...db.on('2027-01-10'),
        recurrence_instance_date: '2027-01-16',
        starts_at: slot('2027-01-16', '17:30').startsAt,
        description: 'Theirs',
        description_json: document('Theirs'),
        id: '00000000-0000-4000-8000-000000009999',
      })
    );
    await fillSeries(privateClient(db.call.supabase), series);

    expect(db.held().slice(-3)).toEqual([
      '01-10 17:30',
      '01-16 17:30',
      '01-17 17:30',
    ]);
    expect(db.notes()).toEqual({ '2027-01-03': 'Own', '2027-01-16': 'Theirs' });
  });

  it('stay when a colleague saves a note at the same moment', async () => {
    const db = await classWithNotes();
    db.beforeNextWrite(() =>
      db.write('2027-01-03', { ...nothing, text: 'Theirs' })
    );
    await db.change('2026-12-26', slot('2026-12-26', '17:45'));
    expect(db.notes()).toEqual({ '2027-01-03': 'Theirs' });
  });

  it('stay in a class with more of them than one answer holds', async () => {
    const db = await classWithNotes();
    const files = Array.from({ length: 50 }, (_, index) => `file ${index}`);
    await db.change('2026-12-26', {
      recurrence: {
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        untilDate: '2027-01-31',
      },
    });
    for (const row of db.sessions()) {
      const day = row.recurrence_instance_date ?? '';
      if (day >= '2026-12-26') db.write(day, { files, tags: [] });
    }
    await db.change('2026-12-26', {
      files: files.slice(1).map((storagePath) => ({ storagePath })),
    });
    for (const day of ['2026-12-26', '2027-01-15', '2027-01-31']) {
      expect(db.filesOn(day)).toEqual(files.slice(1).sort());
    }
  });

  it('can be removed from one session alone', async () => {
    const db = await classWithNotes();
    db.write('2026-12-26', { ...nothing, text: 'Old' });
    db.write('2026-12-27', { ...nothing, text: 'Old' });
    await db.change('2026-12-26', { ...noNote, scope: 'once' });
    expect(db.notes()).toEqual({ '2026-12-27': 'Old' });
  });
});
