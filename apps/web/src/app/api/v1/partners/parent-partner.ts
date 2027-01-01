import { z } from 'zod';

declare const chosen: unique symbol;

/**
 * The center a parent request reads. Only this file makes one, so a route
 * cannot name a center itself.
 */
export type Partner = ('easy' | 'easy-test') & { readonly [chosen]: true };
export type Server = 'production' | 'staging';

/** Staging is a test center in the same database, with the same sign-in. */
const PARTNERS: Record<Server, Partner> = {
  production: 'easy' as Partner,
  staging: 'easy-test' as Partner,
};

/**
 * The app's wish, and in an answer the server it came from. Apps without the
 * choice do not send it.
 */
export const SERVER_HEADER = 'x-easy-server';

const TESTERS = 'PARENT_PORTAL_TESTER_IDS';
const TEST_ACCOUNTS = 'PARENT_PORTAL_TEST_ACCOUNT_IDS';
const MAX_ACCOUNTS = 5;
const accountIds = z.array(z.uuid()).max(MAX_ACCOUNTS);

let reported: string | undefined;

/** Both lists, or two empty ones when either is faulty. */
function lists() {
  const [testers, testAccounts] = [TESTERS, TEST_ACCOUNTS].map((name) => {
    const value = process.env[name]?.trim().toLowerCase();
    return value ? value.split(',').map((id) => id.trim()) : [];
  }) as [string[], string[]];
  const all = [...testers, ...testAccounts];
  if (
    accountIds.safeParse(testers).success &&
    accountIds.safeParse(testAccounts).success &&
    new Set(all).size === all.length
  ) {
    return { testers, testAccounts };
  }
  const faulty = JSON.stringify([testers, testAccounts]);
  if (reported !== faulty) {
    reported = faulty;
    console.error(
      `${TESTERS} and ${TEST_ACCOUNTS} are ignored: each must hold at most ${MAX_ACCOUNTS} account IDs, and no ID twice`
    );
  }
  return { testers: [], testAccounts: [] };
}

/**
 * The servers an account may use, the one for apps without the choice first.
 * `accountId` must come from the verified session.
 */
export function serversFor(accountId: string): [Server, ...Server[]] {
  const { testers, testAccounts } = lists();
  const id = accountId.toLowerCase();
  if (testAccounts.includes(id)) return ['staging'];
  return testers.includes(id) ? ['production', 'staging'] : ['production'];
}

/** Exactly the wished server or a refusal, never the other one instead. */
export function partnerFor(
  accountId: string,
  wish: string | null
): Partner | 'refused' | 'invalid' {
  const servers = serversFor(accountId);
  if (wish === null) return PARTNERS[servers[0]];
  if (wish !== 'production' && wish !== 'staging') return 'invalid';
  return servers.includes(wish) ? PARTNERS[wish] : 'refused';
}

export function serverOf(partner: Partner): Server {
  return partner === PARTNERS.staging ? 'staging' : 'production';
}

/** Staging sends no alerts, and a phone's address serves one account only. */
export function takesPhones(partner: Partner) {
  return serverOf(partner) === 'production';
}
