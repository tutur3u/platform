// @vitest-environment jsdom
import { MIRA_ROOM_NOTICE_VERSION } from '@tuturuuu/realtime/meet';
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import vi from '../../../../../apps/meet/messages/vi.json';
import { hashMiraConsentText, useMiraConsentText } from './mira-consent-box';
import { miraNoticeHash } from './mira-notice.fixtures';
import { miraRoomChoiceText } from './mira-notice-text';

// SHA-256 of the room Mira notice under MIRA_ROOM_NOTICE_VERSION, per locale,
// notice mode and flow: the tick box notice, and the account flow's room
// notice with every About Mira line. A change to the hashed keys, their
// order, the mode selection or any of their strings changes these and forces
// re-consent, so it must ship with a new notice version.
const PINNED = {
  en: {
    room: {
      box: '2052cf2c4917b88ce248eaf880539df147f07fb6f52651e7764977537e4ef21e',
      account:
        'f3e4cafd83cb31f72d2b2ce45145a83f9e61e324635af8ec2ae18e062230d3be',
    },
    self: {
      box: '8920bce0a62831729c223d2d4248a65631841ea7c6568ee3b4d94f48310e6c4a',
      account:
        'd2b429b121ea93448f73c41bb3cd7a7e61e2578ec858fb82431243d28eae0c84',
    },
  },
  vi: {
    room: {
      box: '91c16f4a64133d358496ad5c1f033402039f40b8595c2fdaa7e05cd637a84bae',
      account:
        'c4aea191ba13b71510944e3d928ef46dc335d36648e9fcd848535f490c5ebd16',
    },
    self: {
      box: 'baf6dc7e69058a9abb58646c1c2b1fb25b27456ebd76c72ef4bad0e61d53d05d',
      account:
        '3abd8c572b45c36cf534060810d8407759cdf5b899e3bb0fba5dfdca560089e5',
    },
  },
} as const;
const bundles = { en, vi };
const cases = (['en', 'vi'] as const).flatMap((locale) =>
  (['room', 'self'] as const).map((mode) => [locale, mode] as const)
);

function render<T>(locale: 'en' | 'vi', hook: () => T) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale={locale} messages={bundles[locale]}>
      {children}
    </NextIntlClientProvider>
  );
  return renderHook(hook, { wrapper }).result.current;
}

it('pins the notice to its version', () => {
  expect(MIRA_ROOM_NOTICE_VERSION).toBe('2026-12-03-room-v3');
});

it.each(cases)(
  'hashes the %s %s tick box notice as the server rebuilds it',
  async (locale, mode) => {
    const text = render(locale, () => useMiraConsentText(mode));
    const hash = await hashMiraConsentText(text);
    expect(hash).toBe(PINNED[locale][mode].box);
    expect(hash).toBe(miraNoticeHash({ locale, mode }));
  }
);

it.each(cases)(
  'hashes the %s %s account flow notice as the server rebuilds it',
  async (locale, mode) => {
    const text = render(locale, () => {
      const t = useTranslations('meet.mira_consent');
      return miraRoomChoiceText((key) => t(key), mode);
    });
    const hash = await hashMiraConsentText(text);
    expect(hash).toBe(PINNED[locale][mode].account);
    expect(hash).toBe(miraNoticeHash({ locale, mode, accountFlow: true }));
  }
);
