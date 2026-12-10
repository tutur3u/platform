import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';

declare const serviceRole: unique symbol;

/**
 * A Supabase client created with the service-role key. Workspace sends call
 * `email_appeal_block_statuses`, which only the service role may execute. Only
 * {@link createServiceRoleClient} produces one.
 */
export type ServiceRoleSupabaseClient = SupabaseClient<Database> & {
  readonly [serviceRole]: true;
};

const issued = new WeakSet<object>();

export async function createServiceRoleClient(): Promise<ServiceRoleSupabaseClient> {
  const { createAdminClient } = await import('@tuturuuu/supabase/next/server');
  const client = (await createAdminClient({
    noCookie: true,
  })) as unknown as ServiceRoleSupabaseClient;
  issued.add(client);
  return client;
}

/** Rejects a client that was only cast to the type. */
export function assertServiceRoleClient(client: ServiceRoleSupabaseClient) {
  if (!issued.has(client))
    throw new Error(
      'createEmailService needs a client from createServiceRoleClient()'
    );
}
