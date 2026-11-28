/** Where every action on this page returns: Upskii's own integrations page. */
export const UPSKII_INTEGRATIONS_URL =
  'https://app.upskii.com/settings/integrations';

/** Fixed return targets; Upskii re-reads the link state on either. */
export const UPSKII_RETURN_URL = {
  cancelled: `${UPSKII_INTEGRATIONS_URL}?tuturuuu=cancelled`,
  updated: `${UPSKII_INTEGRATIONS_URL}?tuturuuu=updated`,
} as const;

/** The signed-in Tuturuuu account the decision applies to. */
export type ConsentAccount = {
  avatarUrl: string | null;
  displayName: string | null;
  email: string;
};

/**
 * The page's server-decided state. Exactly one renders; the permission
 * states carry everything their panel needs.
 */
export type ConsentView =
  | { kind: 'not-linked'; account: ConsentAccount | null }
  | {
      kind: 'hosting-unavailable';
      account: ConsentAccount;
      upskiiEmail: string | null;
    }
  | {
      kind: 'needs-grant' | 'granted';
      account: ConsentAccount;
      linkId: string;
      upskiiEmail: string | null;
    };

export type ConsentCopy = {
  allow: string;
  appPair: string;
  back: string;
  cancel: string;
  canItems: [string, string, string];
  canTitle: string;
  cannotItems: [string, string];
  cannotTitle: string;
  countdown: { one: string; other: string };
  description: string;
  grantedBadge: string;
  grantedDescription: string;
  grantedTitle: string;
  hostingDescription: string;
  hostingTitle: string;
  loading: string;
  notLinkedDescription: string;
  notLinkedTitle: string;
  privacy: string;
  returnNow: string;
  revoke: string;
  revoked: string;
  signedInAs: string;
  stay: string;
  successTitle: string;
  switchAccount: string;
  terms: string;
  title: string;
  updateFailed: string;
  upskiiAccount: string;
};

/** Fills `{seconds}` in the plural form for `seconds`. */
export function countdownLabel(
  copy: ConsentCopy['countdown'],
  locale: string,
  seconds: number
) {
  const form = new Intl.PluralRules(locale).select(seconds);
  return (form === 'one' ? copy.one : copy.other).replace(
    '{seconds}',
    String(seconds)
  );
}
