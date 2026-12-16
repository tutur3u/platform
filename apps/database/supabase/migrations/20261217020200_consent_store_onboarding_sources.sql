-- Consent stores accept the sign-up gate as a source, and
-- legal_document_acceptances follows account erasure. Constraints are added
-- NOT VALID here and validated in 20261217020300, so no full-table scan runs
-- under an exclusive lock.
-- Decision and scope: apps/docs/platform/legal-consent-gate.mdx.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- legal_document_acceptances has no writer yet. Its user reference follows
-- account erasure instead of blocking it. It runs first so public.users is
-- locked before the consent stores, the same order an account deletion's
-- cascade takes.
alter table private.legal_document_acceptances
  drop constraint legal_document_acceptances_user_id_fkey,
  add constraint legal_document_acceptances_user_id_fkey
    foreign key (user_id) references public.users(id) on delete cascade not valid;

-- The sign-up gate records optional AI and analytics grants in their existing
-- stores, so those stores accept it as a source. The widened checks are added
-- NOT VALID (existing rows already satisfy the narrower ones) and validated in
-- 20261217020300 without blocking writes.
alter table private.user_ai_data_consent
  drop constraint user_ai_data_consent_source_check,
  add constraint user_ai_data_consent_source_check check (
    source in ('mobile_mira_prompt', 'mobile_settings', 'web_mira_prompt',
      'web_settings', 'web_onboarding', 'mobile_onboarding')
  ) not valid;
alter table private.user_ai_data_consent_events
  drop constraint user_ai_data_consent_events_source_check,
  add constraint user_ai_data_consent_events_source_check check (
    source in ('mobile_mira_prompt', 'mobile_settings', 'web_mira_prompt',
      'web_settings', 'web_onboarding', 'mobile_onboarding')
  ) not valid;
alter table private.user_product_analytics_consent
  drop constraint user_product_analytics_consent_source_check,
  add constraint user_product_analytics_consent_source_check check (
    source in ('web_banner', 'workspace_banner', 'marketing_banner',
      'web_settings', 'mobile_settings', 'web_onboarding', 'mobile_onboarding')
  ) not valid;
alter table private.user_product_analytics_consent_events
  drop constraint user_product_analytics_consent_events_source_check,
  add constraint user_product_analytics_consent_events_source_check check (
    source in ('web_banner', 'workspace_banner', 'marketing_banner',
      'web_settings', 'mobile_settings', 'web_onboarding', 'mobile_onboarding')
  ) not valid;

create or replace function private.record_ai_data_consent(
  p_user_id uuid,
  p_granted boolean,
  p_source text,
  p_policy_version text
)
returns table (
  granted boolean,
  provider text,
  source text,
  policy_version text,
  granted_at timestamptz,
  withdrawn_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_uid uuid := p_user_id;
  v_old_granted boolean;
  v_old_version text;
begin
  if v_uid is null then
    raise exception 'user is required' using errcode = '22023';
  end if;
  if p_granted is null then
    raise exception 'consent decision is required' using errcode = '22023';
  end if;
  if p_source is null or p_source not in (
    'mobile_mira_prompt', 'mobile_settings', 'web_mira_prompt', 'web_settings',
    'web_onboarding', 'mobile_onboarding'
  ) then
    raise exception 'invalid consent source' using errcode = '22023';
  end if;
  if p_policy_version is null
    or p_policy_version !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$' then
    raise exception 'invalid policy version' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('private.user_ai_data_consent:' || v_uid::text, 0)
  );

  select c.granted, c.policy_version
    into v_old_granted, v_old_version
  from private.user_ai_data_consent c
  where c.user_id = v_uid;

  if not found
    or v_old_granted is distinct from p_granted
    or v_old_version is distinct from p_policy_version then
    insert into private.user_ai_data_consent_events
      (user_id, provider, granted, source, policy_version)
    values (v_uid, 'google_gemini', p_granted, p_source, p_policy_version);

    insert into private.user_ai_data_consent as c
      (user_id, provider, granted, source, policy_version, granted_at, withdrawn_at, updated_at)
    values (
      v_uid, 'google_gemini', p_granted, p_source, p_policy_version,
      case when p_granted then now() end, null, now()
    )
    on conflict (user_id) do update set
      granted = excluded.granted,
      source = excluded.source,
      policy_version = excluded.policy_version,
      granted_at = case when excluded.granted then excluded.granted_at else c.granted_at end,
      withdrawn_at = case
        when excluded.granted then null
        when c.granted then now()
        else c.withdrawn_at
      end,
      updated_at = excluded.updated_at;
  end if;

  return query
    select c.granted, c.provider, c.source, c.policy_version, c.granted_at,
      c.withdrawn_at, c.updated_at
    from private.user_ai_data_consent c
    where c.user_id = v_uid;
end;
$$;

revoke all on function private.record_ai_data_consent(uuid, boolean, text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.record_ai_data_consent(uuid, boolean, text, text)
  to service_role;

create or replace function private.record_product_analytics_consent(
  p_user_id uuid,
  p_granted boolean,
  p_source text,
  p_policy_version text
)
returns table (
  granted boolean,
  source text,
  policy_version text,
  granted_at timestamptz,
  withdrawn_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_uid uuid := p_user_id;
  v_old_granted boolean;
  v_old_version text;
begin
  if v_uid is null then
    raise exception 'user is required' using errcode = '22023';
  end if;
  if p_granted is null then
    raise exception 'consent decision is required' using errcode = '22023';
  end if;
  if p_source is null or p_source not in (
    'web_banner', 'workspace_banner', 'marketing_banner',
    'web_settings', 'mobile_settings', 'web_onboarding', 'mobile_onboarding'
  ) then
    raise exception 'invalid consent source' using errcode = '22023';
  end if;
  if p_policy_version is null
    or p_policy_version !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$' then
    raise exception 'invalid policy version' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('private.user_product_analytics_consent:' || v_uid::text, 0)
  );

  select c.granted, c.policy_version
    into v_old_granted, v_old_version
  from private.user_product_analytics_consent c
  where c.user_id = v_uid;

  if not found
    or v_old_granted is distinct from p_granted
    or v_old_version is distinct from p_policy_version then
    insert into private.user_product_analytics_consent_events
      (user_id, granted, source, policy_version)
    values (v_uid, p_granted, p_source, p_policy_version);

    insert into private.user_product_analytics_consent as c
      (user_id, granted, source, policy_version, granted_at, withdrawn_at, updated_at)
    values (
      v_uid, p_granted, p_source, p_policy_version,
      case when p_granted then now() end, null, now()
    )
    on conflict (user_id) do update set
      granted = excluded.granted,
      source = excluded.source,
      policy_version = excluded.policy_version,
      granted_at = case when excluded.granted then excluded.granted_at else c.granted_at end,
      withdrawn_at = case
        when excluded.granted then null
        when c.granted then now()
        else c.withdrawn_at
      end,
      updated_at = excluded.updated_at;
  end if;

  return query
    select c.granted, c.source, c.policy_version, c.granted_at,
      c.withdrawn_at, c.updated_at
    from private.user_product_analytics_consent c
    where c.user_id = v_uid;
end;
$$;

revoke all on function private.record_product_analytics_consent(uuid, boolean, text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.record_product_analytics_consent(uuid, boolean, text, text)
  to service_role;

commit;
