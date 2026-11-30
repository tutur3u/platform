begin;
set local search_path = pg_catalog, pg_temp;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.meet_ai_room_settings (
  meeting_id uuid primary key references public.workspace_meetings(id) on delete cascade,
  credit_source text not null check (credit_source in ('host_workspace', 'personal', 'workspace')),
  payer_ws_id uuid,
  authorized_by uuid not null,
  models jsonb not null default '{}'::jsonb,
  check ((credit_source = 'host_workspace') = (payer_ws_id is null)),
  check (jsonb_typeof(models) = 'object' and pg_column_size(models) <= 1024)
);

comment on table private.meet_ai_room_settings is
  'Service-only Meet AI selections. The Meet server rechecks spend authority on every use of an alternate payer. Stale payer or authorizer identities remain so a revoked selection fails closed.';

alter table private.meet_ai_room_settings enable row level security;
revoke all on table private.meet_ai_room_settings from public, anon, authenticated;
grant select, insert, update on table private.meet_ai_room_settings to service_role;

create policy meet_ai_room_settings_service
  on private.meet_ai_room_settings
  for all to service_role
  using (true)
  with check (true);

commit;
