import { createHash } from 'node:crypto';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import {
  SETTLED_ENTRY_REQUEST_HASH,
  settleHabitTrackerEntry,
} from './entry-receipts';

const ws = 'workspace';
const tracker = 'tracker';
const user = 'signed-in-user';
const key = 'client:entry';
const entry = { id: 'entry', ws_id: ws, tracker_id: tracker, user_id: user };
const accepted = {
  ...entry,
  entry_id: entry.id,
  idempotency_key: key,
  request_hash: '1'.repeat(64),
};
type Row = Record<string, unknown>;

function fixture({
  receipt = accepted,
  savedEntry = entry,
  probe = 'P0404',
  receiptError,
}: {
  receipt?: Row;
  savedEntry?: Row | null;
  probe?: string;
  receiptError?: string;
} = {}) {
  const makeTable = (row: Row | null, error?: string) => {
    const filters: [string, string][] = [];
    const result = () => ({
      data:
        row && filters.every(([column, value]) => row[column] === value)
          ? row
          : null,
      error: error ? { code: error } : null,
    });
    const query = {
      select: () => query,
      eq: vi.fn((column: string, value: string) => {
        filters.push([column, value]);
        return query;
      }),
      is: () => query,
      single: async () => result(),
      maybeSingle: async () => result(),
    };
    return query;
  };
  const claim = vi.fn(async () => ({ error: null }));
  const receipts = { ...makeTable(receipt, receiptError), upsert: claim };
  const entries = makeTable(savedEntry);
  const trackerRow = makeTable({ id: tracker, ws_id: ws });
  const rpc = vi.fn(async (name: string) => ({
    error: {
      code: name === 'habit_tracker_entry_operation_state' ? 'PGRST202' : probe,
    },
    data: null,
  }));
  const db = {
    rpc,
    from: (table: string) => {
      switch (table) {
        case 'workspace_habit_tracker_entry_receipts':
          return receipts;
        case 'workspace_habit_tracker_entries':
          return entries;
        case 'workspace_habit_trackers':
          return trackerRow;
        default:
          throw new Error(`Unexpected table: ${table}`);
      }
    },
  } as unknown as TypedSupabaseClient;
  return {
    run: () => settleHabitTrackerEntry(db, ws, tracker, user, key),
    receipts,
    entries,
    claim,
  };
}

describe('habit entry settlement boundaries', () => {
  it('claims exactly the caller’s key with the reserved hash and reads it by all key columns', async () => {
    const test = fixture();
    expect(await test.run()).toMatchObject({ outcome: 'saved', entry });
    expect(SETTLED_ENTRY_REQUEST_HASH).toBe(
      createHash('sha256').update('habit-tracker-entry:settle:v1').digest('hex')
    );
    expect(test.claim).toHaveBeenCalledExactlyOnceWith(
      {
        tracker_id: tracker,
        user_id: user,
        idempotency_key: key,
        ws_id: ws,
        request_hash: SETTLED_ENTRY_REQUEST_HASH,
        entry_id: null,
      },
      {
        onConflict: 'tracker_id,user_id,idempotency_key',
        ignoreDuplicates: true,
      }
    );
    expect(test.receipts.eq.mock.calls).toEqual([
      ['tracker_id', tracker],
      ['user_id', user],
      ['idempotency_key', key],
    ]);
    expect(test.entries.eq.mock.calls).toEqual([
      ['id', entry.id],
      ['ws_id', ws],
      ['tracker_id', tracker],
      ['user_id', user],
    ]);
  });

  it.each([{ ws_id: 'foreign-workspace' }, { user_id: 'foreign-user' }])(
    'refuses a foreign receipt %j',
    async (scope) => {
      const test = fixture({ receipt: { ...accepted, ...scope } });
      await expect(test.run()).rejects.toMatchObject({ status: 500 });
      expect(test.entries.eq).not.toHaveBeenCalled();
    }
  );

  it.each([{ ws_id: 'foreign-workspace' }, { user_id: 'foreign-user' }, null])(
    'does not return an out-of-scope or vanished entry %j',
    async (scope) => {
      const test = fixture({
        savedEntry: scope ? { ...entry, ...scope } : null,
      });
      expect(await test.run()).toEqual({
        entry: null,
        outcome: 'removed',
        is_own_version: false,
        revision: null,
      });
    }
  );

  it('returns failure when the schema cache cannot resolve the RPC', async () => {
    const test = fixture({ probe: 'PGRST002' });
    await expect(test.run()).rejects.toMatchObject({ status: 500 });
    expect(test.claim).not.toHaveBeenCalled();
  });

  it('returns failure when a claimed receipt cannot be read', async () => {
    const test = fixture({ receiptError: 'XX000' });
    await expect(test.run()).rejects.toMatchObject({ status: 500 });
  });

  it.each([
    ['never_saved', SETTLED_ENTRY_REQUEST_HASH],
    ['removed', accepted.request_hash],
  ])(
    'returns %s on repeated settlement of a receipt without an entry',
    async (outcome, hash) => {
      const test = fixture({
        receipt: { ...accepted, entry_id: null, request_hash: hash },
      });
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(await test.run()).toEqual({
          entry: null,
          outcome,
          is_own_version: false,
          revision: null,
        });
      }
    }
  );
});
