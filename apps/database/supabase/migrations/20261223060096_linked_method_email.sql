-- A provider sign-in method joins an existing account only when the provider
-- has verified its email and that email already belongs to the account: it is
-- the account's own email, or the verified email of a method it already has.
--
-- The first method of a new account needs no match, so sign-up works as before,
-- also with a hidden or missing email. Email, phone and company sign-in (SSO)
-- are left out: Supabase Auth adds them only by its own rules. An existing
-- method is updated at each sign-in, not inserted, so this never runs for it.
--
-- Supabase Auth creates the account and its first method in one transaction,
-- but stamps users.created_at with its own clock. The window absorbs the
-- difference, as in 20261027151480.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function private.require_linked_method_email()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
    method_email text := lower(new.identity_data ->> 'email');
begin
    if not exists (
        select 1 from auth.identities as existing where existing.user_id = new.user_id
    ) and exists (
        select 1 from auth.users as target
        where target.id = new.user_id
            and target.created_at >= transaction_timestamp() - interval '5 minutes'
    ) then
        return new;
    end if;

    if new.identity_data -> 'email_verified' = 'true'::jsonb and method_email <> '' and (
        exists (
            select 1 from auth.users as target
            where target.id = new.user_id and lower(target.email) = method_email
        )
        or exists (
            select 1 from auth.identities as existing
            where existing.user_id = new.user_id
                and lower(existing.identity_data ->> 'email') = method_email
                and existing.identity_data -> 'email_verified' = 'true'::jsonb
        )
    ) then
        return new;
    end if;

    raise exception using
        errcode = '42501',
        message = 'A sign-in method needs the verified email of its account';
end;
$function$;

-- tuturuuu: no-grant (trigger)
revoke all on function private.require_linked_method_email()
    from public, anon, authenticated, service_role;

-- Runs after enforce_azure_identity_link_verification (triggers run by name).
create trigger require_linked_method_email
    before insert on auth.identities
    for each row
    when (new.provider not in ('email', 'phone') and new.provider not like 'sso:%')
    execute function private.require_linked_method_email();
