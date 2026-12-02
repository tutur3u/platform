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
      box: '623a73c1e0c56b4080e7ecc736f7a74558348df94f58adef0318078b7a55b226',
      account:
        '64b0766827d359e71b6f27c5d47a0f1a0a3c8b9f6bc5744549bdbff72edf0882',
    },
    self: {
      box: '80fac94e421bdd24f560bb19f33a079d342696d6b663263b1f8492badccf42b8',
      account:
        '14374b9c470587e8e4642c4c4e96ccb292c808b6c34b927558897211911e3792',
    },
  },
  vi: {
    room: {
      box: 'e21133e2f040cc927132d20fa3f659b8169f89634ceafaf53132a20e4c352361',
      account:
        '119856d499d03e433bb90085fdbc072159cfb6d88c5e8f0f46049879ad21c5e5',
    },
    self: {
      box: '4ffbee59453dd7515f2f52926b55de2f0d43105c0048dba44152e24dec3c69e5',
      account:
        'e805b6d39ad207acfc71b4085de32b9e3ef44f26bbd3e65b3a048550e7bb0ecb',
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
