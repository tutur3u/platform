-- A merge moves the tables it knows and then removes the other contact. Rows in
-- any other table that point to that contact would be deleted or lose it. Such a
-- merge is refused before it changes anything, and names the kind of data.
set local lock_timeout = '2s';
set local statement_timeout = '10s';

-- Every link to a contact whose rows would be lost with the contact. The links
-- come from the database itself, so a new table that is deleted with a contact
-- counts too. The kind 'moved' marks the links that every merge moves.
create function private.contact_merge_unmoved_links()
returns table(link_schema text, link_table text, link_column text, kind text)
language sql
set search_path = pg_catalog, pg_temp
as $$
  select n.nspname::text, c.relname::text, a.attname::text,
    case when concat_ws('.', c.relname, a.attname) = any (array[
        'calendar_event_virtual_participants.user_id',
        'external_user_monthly_report_logs.user_id',
        'external_user_monthly_reports.user_id',
        'healthcare_checkups.patient_id',
        'payroll_run_items.user_id',
        'user_group_post_checks.user_id',
        'user_linked_promotions.user_id',
        'workspace_promotions.owner_id',
        'finance_invoices.customer_id',
        'guest_users_lead_generation.user_id',
        'product_stock_changes.creator_id',
        'user_feedbacks.creator_id',
        'user_feedbacks.user_id',
        'user_group_attendance.user_id',
        'user_indicators.user_id',
        'workforce_contracts.user_id',
        'workspace_user_groups_users.user_id',
        'workspace_user_linked_users.virtual_user_id',
        'workspace_user_status_changes.user_id'
      ]) then 'moved'
    else case c.relname
      when 'workspace_tutoring_sessions' then 'tutoring_sessions'
      when 'tutoring_absence_credits' then 'absence_credits'
      when 'tutoring_absence_followups' then 'tutoring_records'
      when 'tutoring_notification_receipts' then 'tutoring_records'
      when 'tutoring_weak_support_reviews' then 'tutoring_records'
      when 'workspace_tutoring_hours_overrides' then 'tutoring_records'
      when 'workspace_tutoring_learner_preferences' then 'tutoring_records'
      when 'tulearn_parent_student_links' then 'parent_links'
      when 'tulearn_parent_invites' then 'parent_links'
      when 'finance_contact_bank_accounts' then 'bank_accounts'
      when 'finance_bill_split_participants' then 'bill_splits'
      when 'workspace_user_profile_links' then 'profile_links'
      when 'workspace_user_profile_link_submissions' then 'profile_links'
      when 'user_group_post_check_logs' then 'post_history'
      when 'post_email_queue' then 'email_history'
      when 'user_report_email_queue' then 'email_history'
      when 'people_persons' then 'people'
      when 'inventory_owners' then 'stock_owners'
      when 'topic_announcements' then 'announcements'
      when 'topic_announcement_contacts' then 'announcements'
      when 'calendar_event_guests' then 'calendar_guests'
      when 'mail_sender_blocks' then 'mail_blocks'
      else 'other'
    end end
  from pg_constraint k
  cross join lateral unnest(k.conkey, k.confkey) as pair(link_attnum, contact_attnum)
  join pg_attribute target on target.attrelid = k.confrelid
    and target.attnum = pair.contact_attnum and target.attname = 'id'
  join pg_attribute a on a.attrelid = k.conrelid and a.attnum = pair.link_attnum
  join pg_class c on c.oid = k.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  where k.contype = 'f'
    and k.conparentid = 0
    and k.confrelid = 'public.workspace_users'::regclass
    and (
      -- Deleted with the contact, unless the rows only describe the account link
      -- of the removed contact.
      (k.confdeltype = 'c' and concat_ws('.', c.relname, a.attname) <> all (array[
        'contact_account_link_invitations.contact_id',
        'contact_account_provisioned_profiles.profile_id'
      ]))
      -- Kept without the contact, where the contact is part of the data.
      or (k.confdeltype in ('n', 'd') and concat_ws('.', c.relname, a.attname) = any (array[
        'calendar_event_guests.contact_id',
        'finance_bill_split_participants.contact_id',
        'mail_sender_blocks.contact_id',
        'people_persons.contact_id',
        'topic_announcement_contacts.workspace_user_id',
        'topic_announcements.teacher_workspace_user_id',
        'workspace_tutoring_sessions.teacher_user_id',
        'inventory_owners.linked_workspace_user_id'
      ]))
    )
  group by 1, 2, 3, 4
  order by 1, 2, 3
$$;
revoke all on function private.contact_merge_unmoved_links()
from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

-- Before a merge, rows that it will move are fine. Right before the contact is
-- removed (p_all_moved) nothing may be left in those tables either: such rows
-- were added while the merge was running, and trying again moves them.
-- tuturuuu: reviewed(dynamic-sql-review): names come from the catalog and are quoted; the id is a parameter
create function private.refuse_contact_merge_with_unmoved_data(
  p_source_id uuid, p_all_moved boolean
) returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_link record;
  v_found boolean;
  v_kinds text[] := '{}';
  v_left boolean := false;
begin
  for v_link in select * from private.contact_merge_unmoved_links() loop
    continue when v_link.kind = any (v_kinds)
      or (v_link.kind = 'moved' and (v_left or p_all_moved is not true));
    execute format('select exists (select 1 from %I.%I where %I = $1)',
      v_link.link_schema, v_link.link_table, v_link.link_column)
      into v_found using p_source_id;
    if v_found and v_link.kind = 'moved' then
      v_left := true;
    elsif v_found then
      v_kinds := array_append(v_kinds, v_link.kind);
    end if;
  end loop;

  if cardinality(v_kinds) > 0 then
    raise exception 'CONTACT_MERGE_BLOCKED' using errcode = 'P0001',
      detail = (select string_agg(kind, ',' order by kind) from unnest(v_kinds) kind),
      hint = 'The contact still has data that a merge does not move.';
  end if;
  if v_left then
    -- Not 40001: the API may repeat that by itself, and only a new merge helps.
    raise exception 'Merge source changed during merge' using errcode = 'P0001',
      hint = 'Rows were added while the merge was running. Merge again.';
  end if;
end;
$$;
revoke all on function private.refuse_contact_merge_with_unmoved_data(uuid, boolean)
from public, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)

-- A merge in several steps calls this first, before it moves any row.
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

  perform private.refuse_contact_merge_with_unmoved_data(p_source_id, false);

  delete from private.contact_account_provisioned_profiles
  where ws_id = p_ws_id and profile_id = p_target_id;
end;
$$;
revoke all on function private.clear_phased_contact_merge_provenance(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.clear_phased_contact_merge_provenance(uuid,uuid,uuid,uuid) review=service-role-contact-merge
grant execute on function private.clear_phased_contact_merge_provenance(uuid, uuid, uuid, uuid)
to service_role;

-- Every merge calls this right before it removes the contact, with both contacts
-- locked. Rows added since the merge started are found here.
CREATE OR REPLACE FUNCTION private.fee_lock_merge_students(_source_id UUID, _target_id UUID, _ws_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_months TEXT;
  v_moved INTEGER;
BEGIN
  PERFORM private.refuse_contact_merge_with_unmoved_data(_source_id, true);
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
