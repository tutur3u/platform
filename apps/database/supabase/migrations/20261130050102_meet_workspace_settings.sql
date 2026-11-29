-- Workspace-wide Meet defaults.
--
-- One row per workspace holds the room presets that apply to every meeting in
-- it, and whether room Mira may be turned on there.
--   * room_defaults is a JSON object of host room settings (admission, guests,
--     viewer mode, capacity, media locks, activities, chat, notes and
--     recording sharing). The Meet API validates its keys and values; the
--     database bounds its type and size.
--   * revision increases on every change. Realtime tokens carry it, so a room
--     applies a new revision once, to the presets its host has not changed.
--   * The table is private and service-only. The Meet API reads it to sign
--     realtime tokens and writes it after checking manage_workspace_settings;
--     browsers never touch it.
--   * Deleting the workspace removes its row; a deleted editor leaves the row
--     with updated_by null.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.workspace_meet_settings (
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  room_defaults jsonb not null default '{}'::jsonb,
  room_mira_enabled boolean not null default true,
  revision bigint not null default 1,
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_meet_settings_pkey primary key (ws_id),
  constraint workspace_meet_settings_room_defaults_object
    check (jsonb_typeof(room_defaults) = 'object'),
  constraint workspace_meet_settings_room_defaults_size
    check (pg_column_size(room_defaults) <= 4096),
  constraint workspace_meet_settings_revision_positive
    check (revision > 0)
);

comment on table private.workspace_meet_settings is
  'Workspace-wide Meet room defaults and the room Mira switch. Service-only; the Meet API validates room_defaults and checks manage_workspace_settings before writing.';

create index workspace_meet_settings_updated_by_idx
  on private.workspace_meet_settings (updated_by)
  where updated_by is not null;

alter table private.workspace_meet_settings enable row level security;

revoke all on table private.workspace_meet_settings
  from public, anon, authenticated;
grant select, insert, update, delete on table private.workspace_meet_settings
  to service_role;

create policy workspace_meet_settings_service
  on private.workspace_meet_settings
  for all to service_role
  using (true)
  with check (true);

-- Every change advances the revision and the timestamp, so rooms see a new
-- revision even when a writer forgets to set one.
-- tuturuuu: no-grant (trigger)
create function private.bump_workspace_meet_settings_revision()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function private.bump_workspace_meet_settings_revision()
  from public, anon, authenticated, service_role;

create trigger workspace_meet_settings_bump_revision
  before update on private.workspace_meet_settings
  for each row
  execute function private.bump_workspace_meet_settings_revision();

commit;
