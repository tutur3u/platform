-- NON-TRANSACTIONAL: keep this as the only statement; Supabase executes it outside its transaction batch.
-- private.meet_ai_credit_used sums a meeting's reserved and committed holds by this key.
create index concurrently if not exists ai_credit_reservations_meeting_active_idx
  on private.ai_credit_reservations ((metadata ->> 'meetingId'))
  where status in ('reserved', 'committed') and metadata ? 'meetingId';
