import type { Factor, SignedIn } from '../../shared/account-security.ts';
import { line } from '../profile/account.ts';
import { type AccountReads, isRecord, timeOf } from './account-reads.ts';
import { clientOf } from './client-name.ts';

/** More than anybody reads. The page says how many there are. */
const MOST = 200;

/** Null when the answer doesn't say. "None" is only said when it is certain. */
function factorsIn(answer: unknown): Factor[] | null {
  if (!isRecord(answer) || !Array.isArray(answer.all)) return null;
  if (!answer.all.every(isRecord)) return null;
  return answer.all
    .filter((one) => one.factor_type === 'totp' && one.status === 'verified')
    .slice(0, MOST)
    .map((one) => ({
      name: line(one.friendly_name),
      addedAt: timeOf(one.created_at),
    }));
}

/** This one first, then the one that was used last. No address goes along. */
function sessionsIn(
  answer: unknown
): { sessions: SignedIn[]; total: number } | null {
  if (!isRecord(answer) || !Array.isArray(answer.sessions)) return null;
  if (!answer.sessions.every(isRecord)) return null;
  const all = answer.sessions
    .map((one) => ({
      ...clientOf(one.user_agent),
      isCurrent: one.is_current === true,
      lastAt: timeOf(one.updated_at),
    }))
    .sort(
      (a, b) =>
        Number(b.isCurrent) - Number(a.isCurrent) ||
        b.lastAt.localeCompare(a.lastAt)
    );
  return { sessions: all.slice(0, MOST), total: all.length };
}

export const SECURITY_READS: AccountReads = {
  'settings.factors': { at: '/api/auth/mfa/totp/factors', read: factorsIn },
  'settings.sessions': { at: '/api/v1/users/sessions', read: sessionsIn },
};
