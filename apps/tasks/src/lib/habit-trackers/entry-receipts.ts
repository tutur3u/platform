import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Json } from '@tuturuuu/types';
import { HabitTrackerError } from './errors';
import { getTrackerOrThrow, mapEntryRow } from './service';

// SHA-256 of the UTF-8 string `habit-tracker-entry:settle:v1`. Create hashes
// a JSON array tagged `habit-tracker-entry:v1` and reserves this digest.
export const SETTLED_ENTRY_REQUEST_HASH =
  '8f57d2450e481a5af42712352b2d36a7bf5fa0e6454c093f896d917be1d93847';

type ReceiptError = { code?: string } | null;
type ReceiptOutcome = { entry_id: string | null; replayed: boolean };
// The generated RPC types omit the nulls the function accepts.
type ReceiptArgs = {
  p_ws_id: string | null;
  p_tracker_id: string;
  p_user_id: string;
  p_idempotency_key: string;
  p_request_hash: string;
  p_entry_kind: string;
  p_entry_date: string;
  p_occurred_at: string;
  p_values: Json;
  p_primary_value: number | null;
  p_note: string | null;
  p_tags: string[];
};
type ReceiptRpc = (
  fn: 'record_habit_tracker_entry_with_receipt',
  args: ReceiptArgs
) => PromiseLike<{ data: ReceiptOutcome[] | null; error: ReceiptError }>;

export function recordEntryWithReceipt(
  supabase: TypedSupabaseClient,
  args: ReceiptArgs
) {
  const rpc = (supabase.rpc as unknown as ReceiptRpc).bind(supabase);
  return rpc('record_habit_tracker_entry_with_receipt', args);
}

export const isMissingReceiptFunction = (error: ReceiptError) =>
  error?.code === 'PGRST202' || error?.code === '42883';

function assertReceiptStorage(error: ReceiptError) {
  if (
    isMissingReceiptFunction(error) ||
    error?.code === '42P01' ||
    error?.code === '42703' ||
    error?.code === 'PGRST204' ||
    error?.code === 'PGRST205'
  ) {
    throw new HabitTrackerError('Habit entry settlement is unavailable', 503);
  }
}

export async function settleHabitTrackerEntry(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  userId: string,
  idempotencyKey: string
) {
  await getTrackerOrThrow(supabase, wsId, trackerId);

  // A null workspace must hit the RPC's P0404 guard before it can write.
  const { error: probeError } = await recordEntryWithReceipt(supabase, {
    p_ws_id: null,
    p_tracker_id: trackerId,
    p_user_id: userId,
    p_idempotency_key: idempotencyKey,
    p_request_hash: SETTLED_ENTRY_REQUEST_HASH,
    p_entry_kind: 'daily_summary',
    p_entry_date: '1970-01-01',
    p_occurred_at: '1970-01-01T00:00:00Z',
    p_values: {},
    p_primary_value: null,
    p_note: null,
    p_tags: [],
  });
  assertReceiptStorage(probeError);
  if (probeError?.code !== 'P0404') {
    throw new HabitTrackerError('Failed to verify habit entry settlement', 500);
  }

  const receipts = 'workspace_habit_tracker_entry_receipts';
  const { error: claimError } = await supabase.from(receipts).upsert(
    {
      tracker_id: trackerId,
      user_id: userId,
      idempotency_key: idempotencyKey,
      ws_id: wsId,
      request_hash: SETTLED_ENTRY_REQUEST_HASH,
      entry_id: null,
    },
    { onConflict: 'tracker_id,user_id,idempotency_key', ignoreDuplicates: true }
  );
  assertReceiptStorage(claimError);
  if (claimError) {
    throw new HabitTrackerError('Failed to claim habit entry receipt', 500);
  }

  // A new statement can see the receipt from a competing transaction that
  // committed while the insert waited on the primary key.
  const { data: receipt, error: receiptError } = await supabase
    .from(receipts)
    .select('ws_id, entry_id, request_hash')
    .eq('tracker_id', trackerId)
    .eq('user_id', userId)
    .eq('idempotency_key', idempotencyKey)
    .single();
  assertReceiptStorage(receiptError);
  if (receiptError || !receipt || receipt.ws_id !== wsId) {
    throw new HabitTrackerError('Failed to load habit entry receipt', 500);
  }
  if (!receipt.entry_id) {
    return {
      entry: null,
      outcome:
        receipt.request_hash === SETTLED_ENTRY_REQUEST_HASH
          ? ('never_saved' as const)
          : ('removed' as const),
    };
  }

  const { data: entry, error: entryError } = await supabase
    .from('workspace_habit_tracker_entries')
    .select('*')
    .eq('id', receipt.entry_id)
    .eq('ws_id', wsId)
    .eq('tracker_id', trackerId)
    .eq('user_id', userId)
    .maybeSingle();
  if (entryError) {
    throw new HabitTrackerError('Failed to load habit tracker entry', 500);
  }
  return entry
    ? { entry: mapEntryRow(entry), outcome: 'saved' as const }
    : { entry: null, outcome: 'removed' as const };
}
