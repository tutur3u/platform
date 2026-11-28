import en from '../../../../../../../messages/en.json';
import vi from '../../../../../../../messages/vi.json';
import { buildConsentCopy } from './consent-copy';
import type { ConsentAccount } from './consent-model';

export const LINK_ID = '11111111-1111-4111-8111-111111111111';

export const ACCOUNT: ConsentAccount = {
  avatarUrl: null,
  displayName: 'Mai Teacher',
  email: 'mai@example.com',
};

type Messages = Record<string, string>;

/** A next-intl-shaped translator over one locale's real bundle. */
export function translator(locale: 'en' | 'vi') {
  const bundle = (locale === 'vi' ? vi : en)[
    'upskii-live-class-permission'
  ] as Messages;
  const t = (key: string, values?: Record<string, string>) => {
    const message = bundle[key];
    if (message === undefined) throw new Error(`Missing ${locale} key ${key}`);
    return message.replace(/\{(\w+)\}/gu, (_, name: string) =>
      String(values?.[name] ?? `{${name}}`)
    );
  };
  const raw = (key: string) => {
    const message = bundle[key];
    if (message === undefined) throw new Error(`Missing ${locale} key ${key}`);
    return message;
  };
  return { message: t, raw };
}

export function copyFor(
  locale: 'en' | 'vi' = 'en',
  upskiiEmail: string | null = 'mai@upskii.example'
) {
  return buildConsentCopy(translator(locale), upskiiEmail);
}
