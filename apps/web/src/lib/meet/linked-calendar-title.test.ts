import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  decryptField,
  encryptField,
  generateWorkspaceKey,
} from '@tuturuuu/utils/encryption';
import { describe, expect, it } from 'vitest';
import { syncLinkedCalendarTitle } from './linked-calendar-title';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const MEETING = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';

type Row = { id: string; title: string; is_encrypted: boolean };

/** Calendar rows with a compare-and-set update on the stored title. */
function fakeAdmin(rows: Row[], beforeUpdate?: () => void) {
  const filters: unknown[][] = [];
  const updates: { values: { title: string }; where: unknown[][] }[] = [];
  const admin = {
    from: (table: string) => {
      expect(table).toBe('workspace_calendar_events');
      return {
        select: () => {
          const query = {
            eq: (...args: unknown[]) => {
              filters.push(args);
              return filters.length === 5
                ? Promise.resolve({
                    data: rows.map((row) => ({ ...row })),
                    error: null,
                  })
                : query;
            },
          };
          return query;
        },
        update: (values: { title: string }) => {
          beforeUpdate?.();
          const where: unknown[][] = [];
          updates.push({ values, where });
          const chain = {
            eq: (...args: unknown[]) => {
              where.push(args);
              return chain;
            },
            select: async () => {
              const id = where.find(([column]) => column === 'id')?.[1];
              const title = where.find(([column]) => column === 'title')?.[1];
              const row = rows.find((r) => r.id === id && r.title === title);
              if (row) row.title = values.title;
              return { data: row ? [{ id }] : [], error: null };
            },
          };
          return chain;
        },
      };
    },
  } as unknown as TypedSupabaseClient;
  return { admin, filters, updates };
}

const rename = (
  admin: TypedSupabaseClient,
  key: Buffer | null,
  previousName: string,
  name: string
) =>
  syncLinkedCalendarTitle(
    { admin, getWorkspaceKey: async () => key },
    { wsId: WS, meetingId: MEETING, previousName, name }
  );

describe('syncLinkedCalendarTitle', () => {
  it('retitles the meeting’s encrypted event so it decrypts to the new name', async () => {
    const key = generateWorkspaceKey();
    const stored = encryptField('Phuc x Dan strategic planning', key);
    const { admin, filters, updates } = fakeAdmin([
      { id: 'event-1', title: stored, is_encrypted: true },
    ]);
    expect(
      await rename(
        admin,
        key,
        'Phuc x Dan strategic planning',
        'Tuturuuu Strategic Planning'
      )
    ).toEqual({ updated: 1, skipped: 0 });
    expect(filters).toEqual([
      ['ws_id', WS],
      ['provider', 'tuturuuu'],
      ['sync_status', 'local_only'],
      ['scheduling_metadata->>type', 'tuturuuu_meeting'],
      ['scheduling_metadata->>meeting_id', MEETING],
    ]);
    const [update] = updates;
    expect(update?.values.title).not.toContain('Tuturuuu');
    expect(decryptField(update?.values.title ?? '', key)).toBe(
      'Tuturuuu Strategic Planning'
    );
    expect(update?.where).toEqual([
      ['id', 'event-1'],
      ['ws_id', WS],
      ['provider', 'tuturuuu'],
      ['sync_status', 'local_only'],
      ['is_encrypted', true],
      ['scheduling_metadata->>type', 'tuturuuu_meeting'],
      ['scheduling_metadata->>meeting_id', MEETING],
      ['title', stored],
    ]);
  });

  it('keeps an encrypted title within the 255-character column', async () => {
    const key = generateWorkspaceKey();
    const { admin, updates } = fakeAdmin([
      { id: 'event-1', title: encryptField('Old', key), is_encrypted: true },
    ]);
    const long = 'Họp chiến lược Tuturuuu '.repeat(10).trim().slice(0, 255);
    expect(await rename(admin, key, 'Old', long)).toEqual({
      updated: 1,
      skipped: 0,
    });
    const title = updates[0]?.values.title ?? '';
    expect(title.length).toBeLessThanOrEqual(255);
    expect(long.startsWith(decryptField(title, key))).toBe(true);
  });

  it('retitles a plaintext event in plaintext and skips one already current', async () => {
    const { admin, updates } = fakeAdmin([
      { id: 'event-1', title: 'Old name', is_encrypted: false },
      { id: 'event-2', title: 'New name', is_encrypted: false },
    ]);
    expect(await rename(admin, null, 'Old name', 'New name')).toEqual({
      updated: 1,
      skipped: 1,
    });
    expect(updates.map((update) => update.values)).toEqual([
      { title: 'New name' },
    ]);
  });

  it('follows a long previous name stored in its clamped form', async () => {
    const key = generateWorkspaceKey();
    const previous = 'Họp chiến lược Tuturuuu '.repeat(10).trim().slice(0, 255);
    // Store the event the way a long encrypted title is stored: clamped.
    const seed = fakeAdmin([
      { id: 'seed', title: encryptField('Old', key), is_encrypted: true },
    ]);
    await rename(seed.admin, key, 'Old', previous);
    const clamped = seed.updates[0]?.values.title ?? '';
    expect(decryptField(clamped, key)).not.toBe(previous);
    const linked = fakeAdmin([
      { id: 'event-1', title: clamped, is_encrypted: true },
    ]);
    expect(await rename(linked.admin, key, previous, 'Short')).toEqual({
      updated: 1,
      skipped: 0,
    });
  });

  it('keeps a title someone set in Calendar', async () => {
    const key = generateWorkspaceKey();
    const { admin, updates } = fakeAdmin([
      { id: 'event-1', title: 'Board review', is_encrypted: false },
      {
        id: 'event-2',
        title: encryptField('Client kickoff', key),
        is_encrypted: true,
      },
    ]);
    expect(await rename(admin, key, 'Meeting', 'Renamed')).toEqual({
      updated: 0,
      skipped: 2,
    });
    expect(updates).toEqual([]);
  });

  it('never writes a plaintext title into an encrypted event without the key', async () => {
    const key = generateWorkspaceKey();
    const { admin, updates } = fakeAdmin([
      { id: 'event-1', title: encryptField('Old', key), is_encrypted: true },
    ]);
    expect(await rename(admin, null, 'Old', 'New')).toEqual({
      updated: 0,
      skipped: 1,
    });
    expect(updates).toEqual([]);
  });

  it('skips an encrypted title that does not decrypt with the key', async () => {
    // A title encrypted under another key. Its stored text is also used as
    // the previous name, so only the decrypt check can stop the overwrite.
    const stored = encryptField('Old', generateWorkspaceKey());
    const { admin, updates } = fakeAdmin([
      { id: 'event-1', title: stored, is_encrypted: true },
    ]);
    expect(await rename(admin, generateWorkspaceKey(), stored, 'New')).toEqual({
      updated: 0,
      skipped: 1,
    });
    expect(updates).toEqual([]);
  });

  it('counts nothing when the title changed before the update', async () => {
    const row = { id: 'event-1', title: 'Old', is_encrypted: false };
    const { admin } = fakeAdmin([row], () => {
      row.title = 'Edited in Calendar';
    });
    expect(await rename(admin, null, 'Old', 'New')).toEqual({
      updated: 0,
      skipped: 0,
    });
    expect(row.title).toBe('Edited in Calendar');
  });
});
