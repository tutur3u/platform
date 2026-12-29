import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { hashDeviceSecret } from './crypto';
import type { WebAccountDeviceCredential } from './types';

type PrivateDb = ReturnType<
  Awaited<ReturnType<typeof createAdminClient>>['schema']
>;

interface DeviceRow {
  active_user_id: string | null;
  id: string;
  revoked_at: string | null;
  secret_hash: string;
}

export async function getPrivateDb() {
  return (await createAdminClient({ noCookie: true })).schema(
    'private'
  ) as PrivateDb;
}

export async function readVerifiedDevice(
  db: PrivateDb,
  credential: WebAccountDeviceCredential,
  throwOnError: boolean
) {
  const { data, error } = await db
    .from('web_account_devices')
    .select('id, secret_hash, active_user_id, revoked_at')
    .eq('id', credential.deviceId)
    .maybeSingle();
  if (error && throwOnError) throw new Error(error.message);
  const row = data as DeviceRow | null;
  return row &&
    !row.revoked_at &&
    row.secret_hash === hashDeviceSecret(credential.secret)
    ? row
    : null;
}
