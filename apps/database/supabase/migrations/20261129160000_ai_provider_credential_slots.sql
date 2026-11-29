begin;
grant create on schema private to ai_provider_credentials_definer;
set local role ai_provider_credentials_definer;

create function private.list_platform_provider_credential_slots(p_environment text)
returns table(provider text, managed boolean, epoch bigint, default_credential_id uuid)
language sql stable security definer set search_path = '' as $$
  select supported.provider, coalesce(slot.managed, false),
         coalesce(slot.epoch, 0), slot.credential_id
  from (values ('google_ai_studio'), ('google_vertex'), ('openai'), ('anthropic')) supported(provider)
  left join private.provider_credential_defaults slot
    on slot.provider = supported.provider and slot.environment = p_environment
  where p_environment in ('development', 'staging', 'production')
  order by supported.provider;
$$;

revoke all on function private.list_platform_provider_credential_slots(text)
  from public, anon, authenticated, authenticator, service_role,
       ai_provider_credentials_runtime, ai_provider_credentials_verify;
grant execute on function private.list_platform_provider_credential_slots(text)
  to ai_provider_credentials_admin;
create function private.platform_provider_credential_provider(p_id uuid, p_environment text)
returns text language sql stable security definer set search_path = '' as $$
  select c.provider from private.provider_credentials c
  where c.id = p_id and c.environment = p_environment;
$$;

create function private.replay_platform_provider_operation(
  p_operation_id uuid, p_actor_id uuid, p_credential_id uuid, p_environment text,
  p_operation text, p_request_fingerprint bytea
) returns table(revision bigint, secret_revision bigint, epoch bigint, outcome text, replayed boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  event private.provider_credential_events%rowtype;
begin
  select * into event from private.provider_credential_events e where e.operation_id = p_operation_id;
  if not found then return; end if;
  if event.actor_id is distinct from p_actor_id
     or event.credential_id is distinct from p_credential_id
     or event.operation is distinct from p_operation
     or event.request_fingerprint is distinct from p_request_fingerprint
     or not exists (select 1 from private.provider_credentials c
       where c.id = event.credential_id and c.environment = p_environment) then
    raise exception using errcode = '23505', message = 'platform_provider_credential_operation_conflict';
  end if;
  return query select event.revision, event.secret_revision, event.provider_epoch, event.outcome, true;
end;
$$;

revoke all on function private.platform_provider_credential_provider(uuid,text),
  private.replay_platform_provider_operation(uuid,uuid,uuid,text,text,bytea)
  from public, anon, authenticated, authenticator, service_role,
       ai_provider_credentials_runtime, ai_provider_credentials_verify;
grant execute on function private.platform_provider_credential_provider(uuid,text),
  private.replay_platform_provider_operation(uuid,uuid,uuid,text,text,bytea)
  to ai_provider_credentials_admin;
reset role;
revoke create on schema private from ai_provider_credentials_definer;
commit;
