-- Restores the merge preparation and the fee lock step without the check for
-- data that a merge does not move.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '10s';

create or replace function private.clear_phased_contact_merge_provenance(
  p_ws_id uuid, p_source_id uuid, p_target_id uuid, p_actor_id uuid
) returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_source_id is not distinct from p_target_id
    or not coalesce(public.has_workspace_permission(p_ws_id, p_actor_id, 'delete_users'), false)
    or not coalesce(public.has_workspace_permission(p_ws_id, p_actor_id, 'update_users'), false)
    or not exists (
      select 1 from public.workspace_users where ws_id = p_ws_id and id = p_source_id
    )
  then
    raise exception 'Invalid or unauthorized merge' using errcode = '42501';
  end if;

  perform 1 from public.workspace_users
    where ws_id = p_ws_id and id = p_target_id for update;
  if not found then
    raise exception 'Invalid or unauthorized merge' using errcode = '42501';
  end if;

  delete from private.contact_account_provisioned_profiles
  where ws_id = p_ws_id and profile_id = p_target_id;
end;
$$;
revoke all on function private.clear_phased_contact_merge_provenance(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.clear_phased_contact_merge_provenance(uuid,uuid,uuid,uuid) review=service-role-contact-merge
grant execute on function private.clear_phased_contact_merge_provenance(uuid, uuid, uuid, uuid)
to service_role;

CREATE OR REPLACE FUNCTION private.fee_lock_merge_students(_source_id UUID, _target_id UUID, _ws_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_months TEXT;
  v_moved INTEGER;
BEGIN
  SELECT string_agg(to_char(s.period_month, 'YYYY-MM'), ', ' ORDER BY s.period_month) INTO v_months
  FROM public.fee_locks s
  JOIN public.fee_locks t ON t.ws_id = s.ws_id AND t.period_month = s.period_month AND t.student_id = _target_id
  WHERE s.ws_id = _ws_id AND s.student_id = _source_id;
  IF v_months IS NOT NULL THEN
    RAISE EXCEPTION 'FEE_LOCK_MERGE_CONFLICT' USING ERRCODE = '23505',
      DETAIL = 'Both users have a fee lock for: ' || v_months, HINT = 'Resolve these fee locks before merging.';
  END IF;
  UPDATE public.fee_locks SET student_id = _target_id, version = version + 1, updated_at = now()
  WHERE ws_id = _ws_id AND student_id = _source_id;
  GET DIAGNOSTICS v_moved = ROW_COUNT;
  DELETE FROM private.contact_account_provisioned_profiles
  WHERE ws_id = _ws_id AND profile_id = _target_id;
  RETURN v_moved;
END;
$$;
REVOKE ALL ON FUNCTION private.fee_lock_merge_students(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
-- tuturuuu: no-grant (internal)

drop function private.refuse_contact_merge_with_unmoved_data(uuid, boolean);
drop function private.contact_merge_unmoved_links();
commit;
