import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import {
  AUTH_CLIENT_MESSAGE_NAMESPACES,
  getClientMessages,
  getPublicClientMessages,
  MARKETING_CLIENT_MESSAGE_NAMESPACES,
  PUBLIC_CLIENT_MESSAGE_NAMESPACES,
  RATE_LIMIT_COMMON_MESSAGE_KEYS,
  ROOT_CLIENT_MESSAGE_NAMESPACES,
  ROOT_CLIENT_MESSAGE_PATHS,
  UI_CLIENT_MESSAGE_NAMESPACES,
} from './client-messages';

describe('getPublicClientMessages', () => {
  it.each([
    { locale: 'en' as const, messages: en },
    { locale: 'vi' as const, messages: vi },
  ])(
    'renders logout choices without raw keys in $locale',
    ({ locale, messages }) => {
      const catalog = getClientMessages(messages, [
        ...ROOT_CLIENT_MESSAGE_NAMESPACES,
        ...MARKETING_CLIENT_MESSAGE_NAMESPACES,
      ]);
      if (!catalog.logout) throw new Error('Missing logout namespace');
      const t = createTranslator({
        locale,
        messages: { logout: catalog.logout },
      });
      expect(t('logout.logged-out-from', { app: 'App' })).not.toBe(
        'logout.logged-out-from'
      );
      for (const key of [
        'also-logout-question',
        'logout-of-tuturuuu',
        'go-to-dashboard',
        'confirm-title',
        'description',
      ] as const) {
        const path = `logout.${key}` as const;
        expect(t(path)).not.toBe(path);
        expect(t(path)).not.toBe('');
      }
    }
  );

  it('keeps only explicitly client-visible root paths', () => {
    const messages = {
      common: { about: 'About', save: 'Save' },
      'marketing-nav': { products: 'Products' },
      'ws-users': { title: 'Users' },
    };

    expect(getPublicClientMessages(messages)).toEqual({
      common: { about: 'About' },
      'marketing-nav': { products: 'Products' },
    });
  });

  it('keeps the allowlist unique and available in every locale', () => {
    expect(new Set(PUBLIC_CLIENT_MESSAGE_NAMESPACES).size).toBe(
      PUBLIC_CLIENT_MESSAGE_NAMESPACES.length
    );

    const namespaces = new Set([
      ...PUBLIC_CLIENT_MESSAGE_NAMESPACES,
      ...AUTH_CLIENT_MESSAGE_NAMESPACES,
      ...UI_CLIENT_MESSAGE_NAMESPACES,
    ]);

    for (const namespace of namespaces) {
      expect(en).toHaveProperty(namespace);
      expect(vi).toHaveProperty(namespace);
    }
  });

  it('keeps route-group catalogs isolated', () => {
    const auth = getClientMessages(en, AUTH_CLIENT_MESSAGE_NAMESPACES);
    const marketing = getClientMessages(en, [
      ...ROOT_CLIENT_MESSAGE_NAMESPACES,
      ...MARKETING_CLIENT_MESSAGE_NAMESPACES,
    ]);
    const ui = getClientMessages(en, UI_CLIENT_MESSAGE_NAMESPACES);

    expect(auth).toHaveProperty('login');
    expect(auth).not.toHaveProperty('landing');
    expect(marketing).toHaveProperty('landing');
    expect(marketing.commercialComparison).toEqual(en.commercialComparison);
    expect(auth).not.toHaveProperty('commercialComparison');
    expect(marketing).not.toHaveProperty('login');
    expect(ui).toHaveProperty('ui-showcase');
    expect(ui).not.toHaveProperty('onboarding');
  });

  it('ships the Meet Together client namespaces on marketing pages', () => {
    for (const messages of [en, vi]) {
      const marketing = getClientMessages(messages, [
        ...ROOT_CLIENT_MESSAGE_NAMESPACES,
        ...MARKETING_CLIENT_MESSAGE_NAMESPACES,
      ]);
      expect(marketing['meet-together']).toEqual(messages['meet-together']);
      expect(marketing['meet-together-plan-details']).toEqual(
        messages['meet-together-plan-details']
      );
    }
  });

  it('deep-picks only requested shell keys', () => {
    const messages = {
      common: { about: 'About', hidden: 'Do not serialize' },
      'marketing-nav': { all_apps: 'All apps' },
      landing: { title: 'Tuturuuu' },
    };

    expect(
      getClientMessages(messages, ['common.about', 'marketing-nav'])
    ).toEqual({
      common: { about: 'About' },
      'marketing-nav': { all_apps: 'All apps' },
    });
  });

  it('keeps every root shell path available in every locale', () => {
    for (const path of ROOT_CLIENT_MESSAGE_PATHS) {
      expect(getClientMessages(en, [path])).not.toEqual({});
      expect(getClientMessages(vi, [path])).not.toEqual({});
    }
  });

  it('keeps the global rate-limit experience translated on public and auth pages', () => {
    for (const messages of [en, vi]) {
      const publicMessages = getPublicClientMessages(messages);

      expect(publicMessages).toHaveProperty('common.rate_limited_retry');
      expect(publicMessages).toHaveProperty('common.rate_limited_view_details');
      expect(publicMessages).toHaveProperty(
        'common.rate_limited_details_title'
      );
      expect(publicMessages).toHaveProperty(
        'common.rate_limited_details_fields.request'
      );
      expect(publicMessages).toHaveProperty(
        'common.rate_limited_details_sections.headers'
      );
      expect(publicMessages).toHaveProperty('common.close');
    }
  });

  it('covers every literal common key used by the global rate-limit experience', () => {
    const sources = [
      join('src/components/client-providers.tsx'),
      join('src/components/rate-limit-details-dialog.tsx'),
      join('src/components/rate-limit-details-dialog-actions.tsx'),
      join('src/components/rate-limit-details-dialog-parts.tsx'),
    ];
    const commonKeyPattern = /\bt\(['"]([^'"]+)['"]/g;

    for (const source of sources) {
      const contents = readFileSync(source, 'utf8');
      for (const match of contents.matchAll(commonKeyPattern)) {
        const topLevelKey = match[1]?.split('.')[0];
        expect(RATE_LIMIT_COMMON_MESSAGE_KEYS).toContain(topLevelKey);
      }
    }
  });

  it('covers every text the account switcher names in the root shell', () => {
    const source = readFileSync(
      join('src/context/account-switcher-context.tsx'),
      'utf8'
    );
    const keys = [...source.matchAll(/\bt\(\s*'([a-z_]+)'/g)].map(
      ([, key]) => `account_switcher.${key}`
    );

    expect(source).toContain("useTranslations('account_switcher')");
    expect(keys).toContain('account_switcher.session_end_unconfirmed');
    for (const messages of [en, vi]) {
      for (const key of keys) {
        expect(getPublicClientMessages(messages)).toHaveProperty(key);
      }
    }
  });

  it('covers every literal common and download key used by the public shell', () => {
    const sources = [
      join('src/app/[locale]/marketing-nav/marketing-nav-menu.tsx'),
      join('src/app/[locale]/shared/navigation-config.tsx'),
      join('src/app/[locale]/mobile-menu.tsx'),
      join('src/app/[locale]/public-navbar-actions.tsx'),
      join('../../packages/ui/src/components/ui/custom/common-footer.tsx'),
    ];
    const commonKeyPattern =
      /\bt\(['"]((?:common|desktop_download)\.[^'"]+)['"]/g;

    for (const source of sources) {
      const contents = readFileSync(source, 'utf8');
      for (const match of contents.matchAll(commonKeyPattern)) {
        expect(ROOT_CLIENT_MESSAGE_PATHS).toContain(match[1]);
      }
    }
  });

  it('keeps public serialization below one third of the full catalog', () => {
    for (const messages of [en, vi]) {
      const fullBytes = JSON.stringify(messages).length;
      const publicBytes = JSON.stringify(
        getPublicClientMessages(messages)
      ).length;

      expect(publicBytes / fullBytes).toBeLessThan(1 / 3);
    }
  });
});
