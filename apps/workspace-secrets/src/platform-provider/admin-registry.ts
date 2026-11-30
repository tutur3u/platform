import postgres, { type Sql } from 'postgres';

export type RegistryEnv = {
  PLATFORM_PROVIDER_ADMIN_DB?: { connectionString: string };
  PLATFORM_PROVIDER_VERIFY_DB?: { connectionString: string };
  PLATFORM_PROVIDER_RUNTIME_DB?: { connectionString: string };
  PLATFORM_PROVIDER_ENVIRONMENT?: string;
};

export async function withRegistry<T>(
  env: RegistryEnv,
  role: 'admin' | 'verify' | 'runtime',
  run: (
    sql: Sql,
    environment: 'development' | 'staging' | 'production'
  ) => Promise<T>
) {
  const environment = env.PLATFORM_PROVIDER_ENVIRONMENT;
  const binding =
    role === 'admin'
      ? env.PLATFORM_PROVIDER_ADMIN_DB
      : role === 'verify'
        ? env.PLATFORM_PROVIDER_VERIFY_DB
        : env.PLATFORM_PROVIDER_RUNTIME_DB;
  if (
    !binding?.connectionString ||
    (environment !== 'development' &&
      environment !== 'staging' &&
      environment !== 'production')
  )
    throw new Error('unavailable');
  const sql = postgres(binding.connectionString, {
    prepare: false,
    fetch_types: false,
    max: 1,
    connect_timeout: 3,
    onnotice: () => {},
  });
  try {
    return await run(sql, environment);
  } finally {
    await sql.end({ timeout: 1 });
  }
}

export function listCredentials(env: RegistryEnv, cursor: string | null) {
  return withRegistry(env, 'admin', async (sql, environment) => {
    const [rows, slots] = await sql.begin(
      'isolation level repeatable read read only',
      async (tx) => {
        return [
          await tx`select now(),clock_timestamp(),* from private.list_platform_provider_credentials(${environment}, ${cursor}, 51)`,
          await tx`select now(),clock_timestamp(),* from private.list_platform_provider_credential_slots(${environment})`,
        ] as const;
      }
    );
    return {
      data: rows.slice(0, 50).map((r) => ({
        id: r.id,
        provider: r.provider,
        displayName: r.display_name,
        status: r.status,
        isDefault: r.is_default,
        epoch: Number(r.epoch),
        revision: Number(r.revision),
        secretRevision: Number(r.secret_revision),
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
        rotatedAt: r.rotated_at?.toISOString() ?? null,
        lastVerifiedAt: r.last_verified_at?.toISOString() ?? null,
      })),
      slots: slots.map((r) => ({
        provider: r.provider,
        managed: r.managed,
        epoch: Number(r.epoch),
        defaultCredentialId: r.default_credential_id,
      })),
      nextCursor: rows.length > 50 ? rows[49]?.id : undefined,
    };
  });
}

export function listEvents(
  env: RegistryEnv,
  id: string,
  cursor: string | null
) {
  return withRegistry(env, 'admin', async (sql, environment) => {
    const [time, before] = cursor?.split('~') ?? [];
    const rows =
      await sql`select now(),clock_timestamp(),operation_id, actor_id, operation, outcome, revision, provider_epoch,
      to_char(occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as timestamp
      from private.list_platform_provider_credential_events(${id},${environment},${time ?? null},${before ?? null},51)
      order by occurred_at desc,operation_id desc`;
    const last = rows[49];
    return {
      data: rows.slice(0, 50).map((r) => ({
        id: r.operation_id,
        actorUserId: r.actor_id,
        operation: r.operation,
        outcome: r.outcome,
        revision: Number(r.revision),
        providerEpoch: Number(r.provider_epoch),
        occurredAt: r.timestamp,
      })),
      nextCursor:
        rows.length > 50 && last
          ? last.timestamp + '~' + last.operation_id
          : undefined,
    };
  });
}
