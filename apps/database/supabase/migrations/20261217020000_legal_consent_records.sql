-- Account legal consent: append-only evidence of the documents and purposes a
-- person accepted at the consent gate, plus the Auth app_metadata claims the
-- gate reads without a database round trip.
--
-- Shape:
--   * private.user_legal_consent_records        append-only consent evidence
--   * private.record_legal_consent              write, service_role only (Web API)
--   * private.get_legal_consent_state           latest state for one user
--   * private.list_legal_consent_records        proof export for one user
--
-- No date of birth, raw IP address or user agent is stored: the record holds
-- the derived age band, document versions, purposes, locale, channel and app.
-- The sign-up marker and the consent-store source changes follow in separate
-- migrations so no transaction locks auth.users and public.users together.
-- Decision and scope: apps/docs/platform/legal-consent-gate.mdx.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.user_legal_consent_records (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  action text not null check (action in ('accept', 'update', 'withdraw')),
  bundle_version text not null check (
    bundle_version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([._-][A-Za-z0-9]{1,16})?$'
  ),
  material_version integer not null check (material_version between 1 and 10000),
  document_versions jsonb not null check (jsonb_typeof(document_versions) = 'object'),
  granted_purposes text[] not null,
  declined_purposes text[] not null,
  age_band text not null check (age_band in ('adult', 'minor_16_17')),
  age_checked_at timestamptz not null,
  locale text not null check (locale in ('en', 'vi')),
  channel text not null check (channel in ('web', 'mobile', 'api')),
  app text check (app ~ '^[a-z][a-z0-9-]{0,39}$'),
  recorded_at timestamptz not null default now(),
  constraint user_legal_consent_known_purposes check (
    granted_purposes <@ array[
      'terms_and_legal_obligations', 'core_service', 'ai_processing',
      'product_email', 'product_analytics', 'ai_improvement'
    ]::text[]
    and declined_purposes <@ array[
      'terms_and_legal_obligations', 'core_service', 'ai_processing',
      'product_email', 'product_analytics', 'ai_improvement'
    ]::text[]
    and not (granted_purposes && declined_purposes)
  ),
  constraint user_legal_consent_accept_requires_core check (
    action = 'withdraw'
    or granted_purposes @> array['terms_and_legal_obligations', 'core_service']::text[]
  ),
  constraint user_legal_consent_ai_improvement_adult check (
    not ('ai_improvement' = any (granted_purposes)) or age_band = 'adult'
  )
);

create index user_legal_consent_records_user_idx
  on private.user_legal_consent_records (user_id, id desc);

alter table private.user_legal_consent_records enable row level security;

revoke all on table private.user_legal_consent_records
  from public, anon, authenticated, service_role;
revoke all on sequence private.user_legal_consent_records_id_seq
  from public, anon, authenticated, service_role;

grant select on table private.user_legal_consent_records to service_role;

-- Reads are served by the Web API for the verified session user, or for staff
-- through the audited export; no client role reads the table directly.
create policy user_legal_consent_records_service_read
  on private.user_legal_consent_records
  for select to service_role using (true);

-- Append-only evidence; only the account-erasure cascade may delete rows.
create function private.guard_legal_consent_record_change()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE'
    and pg_trigger_depth() > 1
    and not exists (select 1 from public.users u where u.id = old.user_id) then
    return old;
  end if;
  raise exception 'Legal consent evidence is append-only'
    using errcode = '55000';
end;
$$;

revoke all on function private.guard_legal_consent_record_change()
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger)

create trigger guard_legal_consent_record_change
  before update or delete on private.user_legal_consent_records
  for each row execute function private.guard_legal_consent_record_change();

create function private.reject_legal_consent_record_truncate()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'Legal consent evidence is append-only'
    using errcode = '55000';
end;
$$;

revoke all on function private.reject_legal_consent_record_truncate()
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger)

create trigger reject_legal_consent_record_truncate
  before truncate on private.user_legal_consent_records
  for each statement execute function private.reject_legal_consent_record_truncate();

-- The Web API calls this with the verified session user's id after checking
-- the submission against the published bundle. It writes the evidence row and
-- the `legal_consent` app_metadata claim in one transaction. The claim holds
-- the material version only while both required purposes stay granted, so a
-- withdrawal sends the person back to the gate.
create function private.record_legal_consent(
  p_user_id uuid,
  p_action text,
  p_bundle_version text,
  p_material_version integer,
  p_document_versions jsonb,
  p_granted text[],
  p_declined text[],
  p_age_band text,
  p_locale text,
  p_channel text,
  p_app text default null
)
returns table (
  id bigint,
  material_version integer,
  age_band text,
  recorded_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_record private.user_legal_consent_records%rowtype;
  v_previous private.user_legal_consent_records%rowtype;
  v_age_band text := p_age_band;
  v_now timestamptz;
  v_age_checked_at timestamptz;
  v_claim_version integer;
  v_key text;
  v_value jsonb;
begin
  if p_user_id is null then
    raise exception 'user is required' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('accept', 'update', 'withdraw') then
    raise exception 'invalid consent action' using errcode = '22023';
  end if;
  if p_document_versions is null or jsonb_typeof(p_document_versions) <> 'object' then
    raise exception 'document versions are required' using errcode = '22023';
  end if;
  if p_document_versions = '{}'::jsonb
    or (p_action = 'accept'
      and not p_document_versions ?& array['terms', 'privacy', 'personal-data-consent']) then
    raise exception 'document versions are required' using errcode = '22023';
  end if;
  for v_key, v_value in select * from jsonb_each(p_document_versions) loop
    if v_key not in ('terms', 'privacy', 'personal-data-consent', 'ai-notice', 'children-notice')
      or jsonb_typeof(v_value) <> 'string'
      or (v_value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([._-][A-Za-z0-9]{1,16})?$' then
      raise exception 'invalid document version' using errcode = '22023';
    end if;
  end loop;
  if p_granted is null or p_declined is null
    or array_position(p_granted, null) is not null
    or array_position(p_declined, null) is not null then
    raise exception 'purposes are required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('private.user_legal_consent_records:' || p_user_id::text, 0)
  );

  -- Taken after the lock, so record order and timestamps agree under
  -- concurrent writes for one person.
  v_now := clock_timestamp();

  select r.* into v_previous
  from private.user_legal_consent_records r
  where r.user_id = p_user_id
  order by r.id desc
  limit 1;

  if p_action = 'accept' then
    if v_age_band is null then
      raise exception 'age band is required' using errcode = '22023';
    end if;
    -- A stale or replayed submission must not move a newer consent back to
    -- an older material version.
    if v_previous.id is not null
      and p_material_version < v_previous.material_version then
      raise exception 'material version cannot go backwards' using errcode = '22023';
    end if;
    v_age_checked_at := v_now;
  else
    -- Updates and withdrawals change an existing consent at its own material
    -- version and keep the age band of the last check. Only the gate
    -- ('accept') can restore a withdrawn required purpose or move to a newer
    -- material version.
    if v_previous.id is null then
      raise exception 'no consent to change' using errcode = '22023';
    end if;
    if p_material_version is distinct from v_previous.material_version then
      raise exception 'material version can only change at the gate' using errcode = '22023';
    end if;
    if p_action = 'update' and not (v_previous.granted_purposes
        @> array['terms_and_legal_obligations', 'core_service']::text[]) then
      raise exception 'withdrawn consent can only be restored at the gate' using errcode = '22023';
    end if;
    -- A withdrawal only removes purposes: it never grants a new one or
    -- restores one withdrawn earlier.
    if p_action = 'withdraw' and not (p_granted <@ v_previous.granted_purposes) then
      raise exception 'withdrawal cannot grant purposes' using errcode = '22023';
    end if;
    if v_age_band is not null and v_age_band <> v_previous.age_band then
      raise exception 'age band can only change at the gate' using errcode = '22023';
    end if;
    v_age_band := v_previous.age_band;
    v_age_checked_at := v_previous.age_checked_at;
  end if;

  insert into private.user_legal_consent_records (
    user_id, action, bundle_version, material_version, document_versions,
    granted_purposes, declined_purposes, age_band, age_checked_at, locale,
    channel, app, recorded_at
  )
  values (
    p_user_id, p_action, p_bundle_version, p_material_version,
    p_document_versions,
    array(select distinct unnest(p_granted) order by 1),
    array(select distinct unnest(p_declined) order by 1),
    v_age_band, v_age_checked_at, p_locale, p_channel, p_app, v_now
  )
  returning * into v_record;

  v_claim_version := case
    when v_record.granted_purposes
      @> array['terms_and_legal_obligations', 'core_service']::text[]
      then v_record.material_version
    else 0
  end;

  update auth.users u
  set raw_app_meta_data = (
    case
      when jsonb_typeof(u.raw_app_meta_data) = 'object' then u.raw_app_meta_data
      else '{}'::jsonb
    end
  ) || jsonb_build_object(
    'legal_consent', jsonb_build_object(
      'v', v_claim_version,
      'band', v_record.age_band,
      'at', v_record.recorded_at
    )
  ),
  updated_at = v_now
  where u.id = p_user_id;
  if not found then
    raise exception 'account not found' using errcode = '23503';
  end if;

  return query
    select v_record.id, v_claim_version, v_record.age_band, v_record.recorded_at;
end;
$$;

revoke all on function private.record_legal_consent(
  uuid, text, text, integer, jsonb, text[], text[], text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function private.record_legal_consent(
  uuid, text, text, integer, jsonb, text[], text[], text, text, text, text
) to service_role;

-- Latest state, used when a session claim is missing or stale. A person with
-- no record, or whose latest record withdrew a required purpose, gets 0.
create function private.get_legal_consent_state(p_user_id uuid)
returns table (
  material_version integer,
  age_band text,
  granted_purposes text[],
  recorded_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select
    case
      when r.granted_purposes
        @> array['terms_and_legal_obligations', 'core_service']::text[]
        then r.material_version
      else 0
    end,
    r.age_band,
    r.granted_purposes,
    r.recorded_at
  from private.user_legal_consent_records r
  where r.user_id = p_user_id
  order by r.id desc
  limit 1;
$$;

revoke all on function private.get_legal_consent_state(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.get_legal_consent_state(uuid) to service_role;

-- Proof of consent for the person (download) or a regulator request.
create function private.list_legal_consent_records(
  p_user_id uuid,
  p_limit integer default 200
)
returns table (
  id bigint,
  action text,
  bundle_version text,
  material_version integer,
  document_versions jsonb,
  granted_purposes text[],
  declined_purposes text[],
  age_band text,
  age_checked_at timestamptz,
  locale text,
  channel text,
  app text,
  recorded_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select r.id, r.action, r.bundle_version, r.material_version,
    r.document_versions, r.granted_purposes, r.declined_purposes, r.age_band,
    r.age_checked_at, r.locale, r.channel, r.app, r.recorded_at
  from private.user_legal_consent_records r
  where r.user_id = p_user_id
  order by r.id desc
  limit least(greatest(coalesce(p_limit, 200), 1), 1000);
$$;

revoke all on function private.list_legal_consent_records(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.list_legal_consent_records(uuid, integer)
  to service_role;

commit;
