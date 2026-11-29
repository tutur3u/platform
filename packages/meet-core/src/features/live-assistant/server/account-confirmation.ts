import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getTranslations } from 'next-intl/server';
import { MEETING_APP } from '../../../runtime';
import { MeetCallAccessError } from '../../call/lib/call-access';
import type { MeetCallRouteAccess } from '../../call/server/room-service';
import { isMeetUxV2Enabled } from '../../call/server/ux-v2';
import {
  isMiraAccountConfirmed,
  miraConfirmedAt,
  MIRA_ACCOUNT_CONFIRMATION_KEY as KEY,
  MIRA_ACCOUNT_CONFIRMATION_VERSION as VERSION,
  type MiraConfirmationLocale,
} from '../account-confirmation';
import { hashMiraNotice } from '../mira-notice-hash';

export { miraConfirmationLocale } from '../account-confirmation';
import { MiraTtlCache } from '../mira-ttl-cache';

type ConfirmationStatus = 'confirmed' | 'required' | 'unavailable';
type AccountActor = { user: { id: string }; guest?: boolean };
const confirmations = new MiraTtlCache<ConfirmationStatus>();
const confirmedTimes = new MiraTtlCache<number | null>();
const isGuest = (access: MeetCallRouteAccess) =>
  'guest' in access && access.guest === true;
const unavailable = () =>
  new MeetCallAccessError(503, 'Mira confirmation is unavailable');
const ACCOUNT_MISSING = Symbol.for('tuturuuu.meet.miraAccountMissing');

/** Auth reports the account as deleted: not an outage. */
function isMissingUser(error: unknown) {
  const auth = error as { status?: unknown; code?: unknown } | null;
  return auth?.status === 404 || auth?.code === 'user_not_found';
}

/**
 * Whether a confirmation read was refused because the account no longer
 * exists, rather than because Auth could not be reached.
 */
export function isMiraAccountMissing(error: unknown) {
  return (
    !!error &&
    typeof error === 'object' &&
    Reflect.get(error, ACCOUNT_MISSING) === true
  );
}

export function usesMiraAccountConfirmation() {
  return MEETING_APP === 'meet' && isMeetUxV2Enabled();
}

export async function readMiraAccountConfirmationStatus(
  userId: string
): Promise<ConfirmationStatus> {
  try {
    const db = await createAdminClient({ noCookie: true });
    const { data, error } = await db.auth.admin.getUserById(userId);
    if (error || data.user?.id !== userId) return 'unavailable';
    return isMiraAccountConfirmed(data.user.app_metadata[KEY])
      ? 'confirmed'
      : 'required';
  } catch {
    return 'unavailable';
  }
}

/**
 * When the account last confirmed Mira (0 for an undated marker), or null
 * when it has no confirmation. A failed lookup throws instead, so callers
 * never mistake an outage for a withdrawn confirmation; a deleted account
 * throws the same refusal, marked (`isMiraAccountMissing`) so callers can
 * refuse instead of waiting the outage out.
 */
export async function readMiraConfirmedAt(userId: string) {
  return confirmedTimes.read(
    userId,
    async () => {
      const db = await createAdminClient({ noCookie: true });
      const { data, error } = await db.auth.admin.getUserById(userId);
      if (error) {
        const refusal = unavailable();
        if (isMissingUser(error)) Reflect.set(refusal, ACCOUNT_MISSING, true);
        throw refusal;
      }
      if (data.user?.id !== userId) return null;
      return miraConfirmedAt(data.user.app_metadata[KEY]);
    },
    (value) => value !== null
  );
}

export async function readMiraAccountConfirmation(access: MeetCallRouteAccess) {
  if (isGuest(access)) return 'guest';
  const userId = access.user.id;
  return confirmations.read(
    userId,
    () => readMiraAccountConfirmationStatus(userId),
    (status) => status === 'confirmed'
  );
}

export async function requireMiraAccountConfirmation(
  access: MeetCallRouteAccess
) {
  const status = await readMiraAccountConfirmation(access);
  if (status === 'confirmed') return;
  if (status === 'unavailable') throw unavailable();
  throw new MeetCallAccessError(
    403,
    'Confirm your account before using Mira',
    'MIRA_ACCOUNT_CONFIRMATION_REQUIRED'
  );
}

function requireMiraAccountActor(
  access: AccountActor,
  expectedActorId: string
) {
  if (access.guest || expectedActorId !== access.user.id)
    throw new MeetCallAccessError(403, 'Mira account changed');
  return access.user.id;
}

export async function confirmMiraAccount(
  access: AccountActor,
  expectedActorId: string,
  locale: MiraConfirmationLocale
) {
  const userId = requireMiraAccountActor(access, expectedActorId);
  const status = await readMiraAccountConfirmationStatus(userId);
  if (status === 'confirmed') return;
  if (status !== 'required') throw unavailable();

  const t = await getTranslations({ locale, namespace: 'meet.mira_consent' });
  const marker = {
    version: VERSION,
    confirmedAt: new Date().toISOString(),
    locale,
    textHash: await hashMiraNotice(t('account_statement')),
  };
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db.auth.admin.updateUserById(userId, {
    app_metadata: { [KEY]: marker },
  });
  const stored = data.user?.app_metadata[KEY];
  if (error || data.user?.id !== userId || !isMiraAccountConfirmed(stored))
    throw unavailable();
}

export async function withdrawMiraAccount(
  access: AccountActor,
  expectedActorId: string
) {
  const userId = requireMiraAccountActor(access, expectedActorId);
  confirmations.delete(userId);
  confirmedTimes.delete(userId);
  try {
    const db = await createAdminClient({ noCookie: true });
    // Auth merges app metadata and treats a null value as deletion.
    const { data, error } = await db.auth.admin.updateUserById(userId, {
      app_metadata: { [KEY]: null },
    });
    if (error || data.user?.id !== userId || KEY in data.user.app_metadata)
      throw unavailable();
  } finally {
    confirmations.delete(userId);
    confirmedTimes.delete(userId);
  }
}
