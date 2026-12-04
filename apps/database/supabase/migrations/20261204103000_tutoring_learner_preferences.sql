-- Per-learner tutoring preferences: the campus a learner is tutored at (which
-- may differ from their class campus), the weekdays they can attend tutoring,
-- whether absences should queue make-up sessions, and a short staff note.
--
-- apps/web tutoring routes are the owning boundary: they authorize the actor
-- (view_user_groups to read, update_user_groups_scores to write) and use
-- service-role private schema access. The authenticated policies below repeat
-- the same matrix so the table stays fenced if a client grant is ever added.

-- Empty means every weekday. Values are JavaScript weekdays (Sunday is 0),
-- distinct and without nulls.
create function private.tutoring_learner_weekdays_valid(p_days smallint[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_days is not null
    and pg_catalog.cardinality(p_days) <= 7
    and pg_catalog.array_position(p_days, null) is null
    and p_days operator(pg_catalog.<@) array[0, 1, 2, 3, 4, 5, 6]::smallint[]
    and pg_catalog.cardinality(p_days) = (
      select pg_catalog.count(distinct day) from pg_catalog.unnest(p_days) as day
    );
$$;

revoke all on function private.tutoring_learner_weekdays_valid(smallint[])
  from public, anon, authenticated;
grant execute on function private.tutoring_learner_weekdays_valid(smallint[])
  to service_role;

create table private.workspace_tutoring_learner_preferences (
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null,
  campus_label text,
  available_weekdays smallint[] not null default '{}'::smallint[],
  skip_absence_make_up boolean not null default false,
  note text,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (ws_id, user_id),
  -- The learner must belong to the same workspace as the preference row.
  constraint workspace_tutoring_learner_preferences_learner_fkey
    foreign key (ws_id, user_id)
    references public.workspace_users(ws_id, id) on delete cascade,
  constraint workspace_tutoring_learner_preferences_campus_check
    check (
      campus_label is null
      or (
        char_length(campus_label) between 1 and 80
        and campus_label = btrim(campus_label)
      )
    ),
  constraint workspace_tutoring_learner_preferences_weekdays_check
    check (private.tutoring_learner_weekdays_valid(available_weekdays)),
  constraint workspace_tutoring_learner_preferences_note_check
    check (note is null or char_length(note) <= 500)
);

comment on table private.workspace_tutoring_learner_preferences is
  'Per-learner tutoring campus, available weekdays and make-up opt-out, served through apps/web tutoring APIs.';

revoke all on table private.workspace_tutoring_learner_preferences
  from public, anon, authenticated;
grant select, insert, update, delete
  on table private.workspace_tutoring_learner_preferences
  to service_role;

alter table private.workspace_tutoring_learner_preferences
  enable row level security;

create policy "Service role can manage tutoring learner preferences"
  on private.workspace_tutoring_learner_preferences
  for all
  to service_role
  using (true)
  with check (true);

create policy account_required_mfa
  on private.workspace_tutoring_learner_preferences
  as restrictive for all to authenticated
  using ((select public.account_required_mfa_satisfied()))
  with check ((select public.account_required_mfa_satisfied()));

create policy "Group viewers can read tutoring learner preferences"
  on private.workspace_tutoring_learner_preferences
  for select
  to authenticated
  using (
    public.has_workspace_permission(
      ws_id, (select auth.uid()), 'view_user_groups'
    ) is true
  );

create policy "Tutoring managers can insert learner preferences"
  on private.workspace_tutoring_learner_preferences
  for insert
  to authenticated
  with check (
    public.has_workspace_permission(
      ws_id, (select auth.uid()), 'update_user_groups_scores'
    ) is true
  );

create policy "Tutoring managers can update learner preferences"
  on private.workspace_tutoring_learner_preferences
  for update
  to authenticated
  using (
    public.has_workspace_permission(
      ws_id, (select auth.uid()), 'update_user_groups_scores'
    ) is true
  )
  with check (
    public.has_workspace_permission(
      ws_id, (select auth.uid()), 'update_user_groups_scores'
    ) is true
  );

create policy "Tutoring managers can delete learner preferences"
  on private.workspace_tutoring_learner_preferences
  for delete
  to authenticated
  using (
    public.has_workspace_permission(
      ws_id, (select auth.uid()), 'update_user_groups_scores'
    ) is true
  );

-- The make-up queue reads the opted-out learners of one workspace.
create index workspace_tutoring_learner_preferences_skip_idx
  on private.workspace_tutoring_learner_preferences (ws_id)
  where skip_absence_make_up;

notify pgrst, 'reload schema';
