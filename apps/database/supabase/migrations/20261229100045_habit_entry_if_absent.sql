begin;
set local lock_timeout = '5s';

alter table public.workspace_habit_tracker_entries
  add column revision bigint not null default 1;
alter table public.workspace_habit_tracker_entry_receipts
  add column entry_revision bigint;

-- Track every row write independently of its values and timestamp.
create function public.set_habit_tracker_entry_revision()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.revision := 1;
  else
    new.revision := old.revision + 1;
  end if;
  return new;
end;
$$;

create trigger workspace_habit_tracker_entries_revision
  before insert or update on public.workspace_habit_tracker_entries
  for each row execute function public.set_habit_tracker_entry_revision();

-- Both record functions bind the receipt after writing the entry, while the
-- entry row is still locked by their transaction. Deletion clears the proof.
create function public.capture_habit_tracker_entry_receipt_revision()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.entry_id is null then
    new.entry_revision := null;
  elsif old.entry_id is null then
    select entry.revision into new.entry_revision
    from public.workspace_habit_tracker_entries entry
    where entry.id = new.entry_id
      and entry.ws_id = new.ws_id
      and entry.tracker_id = new.tracker_id
      and entry.user_id = new.user_id;
  elsif new.entry_id = old.entry_id then
    new.entry_revision := old.entry_revision;
  else
    new.entry_revision := null;
  end if;
  return new;
end;
$$;

create trigger workspace_habit_tracker_entry_receipts_revision
  before update of entry_id on public.workspace_habit_tracker_entry_receipts
  for each row execute function public.capture_habit_tracker_entry_receipt_revision();

revoke all on function public.set_habit_tracker_entry_revision()
  from public, anon, authenticated;
revoke all on function public.capture_habit_tracker_entry_receipt_revision()
  from public, anon, authenticated;

-- Return the public entry and its proof from the same statement snapshot.
create function public.habit_tracker_entry_operation_state(
  p_ws_id uuid,
  p_tracker_id uuid,
  p_user_id uuid,
  p_idempotency_key text
)
returns table (entry jsonb, is_own_version boolean, revision bigint, request_hash text)
language sql
stable
security invoker
set search_path = ''
as $$
  select to_jsonb(current_entry) - 'revision',
    coalesce(receipt.entry_revision = current_entry.revision, false),
    current_entry.revision, receipt.request_hash
  from public.workspace_habit_tracker_entry_receipts receipt
  left join public.workspace_habit_tracker_entries current_entry
    on current_entry.id = receipt.entry_id
    and current_entry.ws_id = receipt.ws_id
    and current_entry.tracker_id = receipt.tracker_id
    and current_entry.user_id = receipt.user_id
  where receipt.ws_id = p_ws_id
    and receipt.tracker_id = p_tracker_id
    and receipt.user_id = p_user_id
    and receipt.idempotency_key = p_idempotency_key;
$$;
revoke all on function public.habit_tracker_entry_operation_state(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.habit_tracker_entry_operation_state(uuid, uuid, uuid, text)
  to service_role;

-- The receipt serializes same-key retries. A conflicting daily-summary write
-- raises inside the same transaction, releasing the receipt for a later try.
create or replace function public.record_habit_tracker_entry_if_absent(
  p_ws_id uuid,
  p_tracker_id uuid,
  p_user_id uuid,
  p_idempotency_key text,
  p_request_hash text,
  p_entry_kind text,
  p_entry_date date,
  p_occurred_at timestamptz,
  p_values jsonb,
  p_primary_value numeric,
  p_note text,
  p_tags text[]
)
returns table (entry_id uuid, replayed boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_receipt public.workspace_habit_tracker_entry_receipts%rowtype;
  v_entry_id uuid;
begin
  perform 1
  from public.workspace_habit_trackers tracker
  where tracker.id = p_tracker_id and tracker.ws_id = p_ws_id;
  if not found then
    raise exception 'habit tracker not found in workspace'
      using errcode = 'P0404';
  end if;

  insert into public.workspace_habit_tracker_entry_receipts (
    tracker_id, user_id, idempotency_key, ws_id, request_hash
  )
  values (
    p_tracker_id, p_user_id, p_idempotency_key, p_ws_id, p_request_hash
  )
  on conflict on constraint workspace_habit_tracker_entry_receipts_pkey
  do nothing;

  if not found then
    select receipt.* into v_receipt
    from public.workspace_habit_tracker_entry_receipts receipt
    where receipt.tracker_id = p_tracker_id
      and receipt.user_id = p_user_id
      and receipt.idempotency_key = p_idempotency_key;
    if v_receipt.ws_id <> p_ws_id
      or v_receipt.request_hash <> p_request_hash then
      raise exception 'habit tracker operation key reused for a different request'
        using errcode = 'P0409';
    end if;
    return query select v_receipt.entry_id, true;
    return;
  end if;

  if p_entry_kind = 'daily_summary' then
    insert into public.workspace_habit_tracker_entries as entry (
      ws_id, tracker_id, user_id, entry_kind, entry_date, occurred_at,
      values, primary_value, note, tags, created_by
    )
    values (
      p_ws_id, p_tracker_id, p_user_id, 'daily_summary', p_entry_date,
      p_occurred_at, p_values, p_primary_value, p_note,
      coalesce(p_tags, '{}'::text[]), p_user_id
    )
    on conflict (tracker_id, user_id, entry_date)
      where entry_kind = 'daily_summary'
    do nothing
    returning entry.id into v_entry_id;
    if not found then
      raise exception 'this day already has a habit tracker entry'
        using errcode = 'P0410';
    end if;
  else
    insert into public.workspace_habit_tracker_entries as entry (
      ws_id, tracker_id, user_id, entry_kind, entry_date, occurred_at,
      values, primary_value, note, tags, created_by
    )
    values (
      p_ws_id, p_tracker_id, p_user_id, p_entry_kind, p_entry_date,
      p_occurred_at, p_values, p_primary_value, p_note,
      coalesce(p_tags, '{}'::text[]), p_user_id
    )
    returning entry.id into v_entry_id;
  end if;

  update public.workspace_habit_tracker_entry_receipts receipt
  set entry_id = v_entry_id
  where receipt.tracker_id = p_tracker_id
    and receipt.user_id = p_user_id
    and receipt.idempotency_key = p_idempotency_key;

  return query select v_entry_id, false;
end;
$$;

revoke all on function public.record_habit_tracker_entry_if_absent(
  uuid, uuid, uuid, text, text, text, date, timestamptz, jsonb, numeric, text,
  text[]
) from public, anon, authenticated;
grant execute on function public.record_habit_tracker_entry_if_absent(
  uuid, uuid, uuid, text, text, text, date, timestamptz, jsonb, numeric, text,
  text[]
) to service_role;


commit;
