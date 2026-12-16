-- Marks new Auth accounts for the legal consent gate. Kept in its own
-- transaction so it locks only auth.users.
-- Decision and scope: apps/docs/platform/legal-consent-gate.mdx.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- New accounts carry `legal_consent_required`, so the gate can apply to new
-- sign-ups before it applies to existing accounts. QA and fleet synthetic
-- accounts are not marked: they are recognised by their marker or by their
-- reserved address, because QA provisioning adds the marker in a later update. The value is computed by a separate function so a
-- fault can be injected in tests; any fault leaves the row unchanged and never
-- blocks sign-up.
create function private.legal_consent_required_stamp(p_meta jsonb, p_email text)
returns jsonb
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_meta is not null and jsonb_typeof(p_meta) <> 'object' then p_meta
    when coalesce(p_meta, '{}'::jsonb) ? 'qa_test'
      or coalesce(p_meta, '{}'::jsonb) ? 'tuturuuu_fleet_smoke'
      or private.is_qa_test_address(p_email)
      or coalesce(lower(p_email) like '%@smoke.tuturuuu.com', false) then p_meta
    else coalesce(p_meta, '{}'::jsonb)
      || jsonb_build_object('legal_consent_required', true)
  end;
$$;

revoke all on function private.legal_consent_required_stamp(jsonb, text)
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger helper)

create function private.stamp_legal_consent_required()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_meta jsonb;
begin
  begin
    v_meta := private.legal_consent_required_stamp(new.raw_app_meta_data, new.email);
    new.raw_app_meta_data := v_meta;
  exception when others then
    raise warning 'legal consent marker skipped (%)', sqlstate;
  end;
  return new;
end;
$$;

revoke all on function private.stamp_legal_consent_required()
  from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (trigger)

-- Named to run after the guard_* insert triggers, which see the row as sent.
create trigger stamp_legal_consent_required
  before insert on auth.users
  for each row execute function private.stamp_legal_consent_required();

commit;
