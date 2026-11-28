import type { ConsentCopy } from './consent-model';

/** The two translator calls the copy needs, from next-intl or a fixture. */
export type ConsentTranslate = {
  message: (key: string, values?: Record<string, string>) => string;
  raw: (key: string) => unknown;
};

/** Every string the consent page renders, from `upskii-live-class-permission`. */
export function buildConsentCopy(
  translate: ConsentTranslate,
  upskiiEmail: string | null
): ConsentCopy {
  const t = translate.message;
  const raw = (key: string) => String(translate.raw(key));
  return {
    allow: t('allow'),
    appPair: t('app_pair'),
    back: t('back'),
    cancel: t('cancel'),
    canItems: [t('can_create'), t('can_open'), t('can_presence')],
    canTitle: t('can_title'),
    cannotItems: [t('cannot_read'), t('cannot_control')],
    cannotTitle: t('cannot_title'),
    countdown: {
      one: raw('success_countdown_one'),
      other: raw('success_countdown_other'),
    },
    description: t('description'),
    grantedBadge: t('granted_badge'),
    grantedDescription: t('granted_description'),
    grantedTitle: t('granted_title'),
    hostingDescription: t('hosting_description'),
    hostingTitle: t('hosting_title'),
    loading: t('loading'),
    notLinkedDescription: t('not_linked_description'),
    notLinkedTitle: t('not_linked_title'),
    privacy: t('privacy'),
    returnNow: t('return_now'),
    revoke: t('revoke'),
    revoked: t('revoked'),
    signedInAs: t('signed_in_as'),
    stay: t('stay'),
    successTitle: t('success_title'),
    switchAccount: t('switch_account'),
    terms: t('terms'),
    title: t('title'),
    updateFailed: t('update_failed'),
    upskiiAccount: upskiiEmail
      ? t('upskii_account', { email: upskiiEmail })
      : '',
  };
}
