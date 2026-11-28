import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/web/messages/en.json';
import vi from '../../../../apps/web/messages/vi.json';
import { buildConsentCopy } from '../../../../apps/web/src/app/[locale]/(auth)/integrations/upskii/live-class-permission/consent-copy';
import type { ConsentView } from '../../../../apps/web/src/app/[locale]/(auth)/integrations/upskii/live-class-permission/consent-model';
import { ConsentFrame } from '../../../../apps/web/src/app/[locale]/(auth)/integrations/upskii/live-class-permission/consent-parts';
import {
  ConsentScreen,
  ConsentSkeleton,
} from '../../../../apps/web/src/app/[locale]/(auth)/integrations/upskii/live-class-permission/consent-screen';
import './fixture.css';

// ?theme=dark|light ?locale=vi
// ?state=needs-grant|granted|not-linked|hosting|loading (default needs-grant)
// ?outcome=error|stale|reject for the stubbed action (default updated)
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') === 'dark'
);
document.documentElement.dataset.ui = 'sorbet';
document.documentElement.lang = locale;

type Bundle = Record<string, string>;
const bundle = (locale === 'vi' ? vi : en)[
  'upskii-live-class-permission'
] as Bundle;
const translate = {
  message: (key: string, values?: Record<string, string>) =>
    (bundle[key] ?? key).replace(
      /\{(\w+)\}/gu,
      (_, n: string) => values?.[n] ?? ''
    ),
  raw: (key: string) => bundle[key] ?? key,
};

const account = {
  avatarUrl: null,
  displayName: 'Nguyễn Minh Anh',
  email: 'minh.anh@school.example',
};
const upskiiEmail = 'minh.anh@upskii.example';
const linkId = '11111111-1111-4111-8111-111111111111';
const state = params.get('state') ?? 'needs-grant';
const view: ConsentView =
  state === 'granted'
    ? { kind: 'granted', account, linkId, upskiiEmail }
    : state === 'not-linked'
      ? { kind: 'not-linked', account }
      : state === 'hosting'
        ? { kind: 'hosting-unavailable', account, upskiiEmail }
        : { kind: 'needs-grant', account, linkId, upskiiEmail };

const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch: async () => {},
};
const copy = buildConsentCopy(translate, upskiiEmail);

createRoot(document.getElementById('root') as HTMLElement).render(
  <AppRouterContext.Provider value={router as never}>
    <ConsentFrame copy={copy} locale={locale}>
      {state === 'loading' ? (
        <ConsentSkeleton label={copy.loading} />
      ) : (
        <ConsentScreen
          copy={copy}
          locale={locale}
          switchHref="#switch-account"
          view={view}
        />
      )}
    </ConsentFrame>
  </AppRouterContext.Provider>
);
