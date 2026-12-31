import { type QueryKey, useQuery } from '@tanstack/react-query';
import type { Credits, Plan } from '../../../../../src/shared/account-plan';
import type {
  Factor,
  SignedIn,
} from '../../../../../src/shared/account-security';
import { call } from '../../this-mac';
import { useAppFacts } from './mac-api';

/** What Settings asks the account. No page waits for any of it. */
const ANSWERS = [
  ...(['profile', 'public-profile', 'factors', 'sessions'] as const),
  ...(['plan', 'credits'] as const),
] as const;

export const isOfAccount = ([area, key]: QueryKey) =>
  area === 'settings-mac' && ANSWERS.some((one) => one === key);

/**
 * Asks the account for one answer. `isAhead`: nobody opened its page yet. While
 * this Mac is chosen, that is not asked.
 */
function useAccountAnswer<Answer>(
  key: (typeof ANSWERS)[number],
  name: string,
  isAhead = false
) {
  const facts = useAppFacts().data;
  const enabled = facts?.signedIn === true && !(isAhead && facts.isHere);
  return useQuery({
    queryKey: ['settings-mac', key],
    enabled,
    queryFn: async () => {
      const answer = await call(name);
      if (!answer.ok) throw new Error();
      return answer.value as Answer;
    },
    staleTime: Infinity,
    retry: false,
    retryOnMount: false,
  });
}

export const useProfile = (isAhead?: boolean) =>
  useAccountAnswer<{ name: string; email: string }>(
    'profile',
    'settings.profile',
    isAhead
  );

export const usePublicProfile = (isAhead?: boolean) =>
  useAccountAnswer<{
    name: string;
    handle: string;
    bio: string;
    picture: string;
  }>('public-profile', 'settings.publicProfile', isAhead);

export const useFactors = (isAhead?: boolean) =>
  useAccountAnswer<Factor[]>('factors', 'settings.factors', isAhead);

export const useSessions = (isAhead?: boolean) =>
  useAccountAnswer<{ sessions: SignedIn[]; total: number }>(
    'sessions',
    'settings.sessions',
    isAhead
  );

export const usePlan = (isAhead?: boolean) =>
  useAccountAnswer<Plan>('plan', 'settings.plan', isAhead);

export const useCredits = (isAhead?: boolean) =>
  useAccountAnswer<Credits>('credits', 'settings.credits', isAhead);

/** Asks as Settings opens, so that a page has its answer before it is chosen. */
export function useAccountAhead() {
  useProfile(true);
  usePublicProfile(true);
  useFactors(true);
  useSessions(true);
  usePlan(true);
  useCredits(true);
}
