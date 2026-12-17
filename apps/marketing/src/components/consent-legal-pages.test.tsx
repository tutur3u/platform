// @vitest-environment jsdom
import {
  CONSENT_DOCUMENT_PATHS,
  type ConsentDocumentKind,
  getConsentDocument,
  stripInternalReviewSentences,
} from '@tuturuuu/legal';
import type { BridgePage } from '@tuturuuu/start-bridge/pages';
import {
  type BridgePageModules,
  resolveBridgePage,
} from '@tuturuuu/start-bridge/start/page-render';
import { createTranslator } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import viMessages from '../../messages/vi.json';
import AiNoticePage from '../app/[locale]/(marketing)/legal/ai-notice/page';
import ChildrenNoticePage from '../app/[locale]/(marketing)/legal/children/page';
import PersonalDataConsentPage from '../app/[locale]/(marketing)/legal/personal-data-consent/page';
import { pageModules } from '../start-bridge/page-modules.bridge.gen';
import { pages } from '../start-bridge/page-registry.bridge.gen';
import { LegalHubNav } from './legal/legal-hub-nav';

// Vitest resolves the client build of next-intl, which has no getTranslations.
vi.mock('next-intl/server', () => ({
  getTranslations: async ({
    locale,
    namespace,
  }: {
    locale: 'en' | 'vi';
    namespace: 'marketingSeo';
  }) =>
    createTranslator({
      locale,
      namespace,
      messages: locale === 'vi' ? viMessages : en,
      onError: (error) => {
        throw error;
      },
    }),
}));

// The gateway sends every /legal/* request to this Worker, so each consent
// document linked from sign-up must be a page here, not only in apps/web.
const CONSENT_PAGES = [
  ['personal-data-consent', PersonalDataConsentPage],
  ['ai-notice', AiNoticePage],
  ['children-notice', ChildrenNoticePage],
] as const satisfies readonly [ConsentDocumentKind, unknown][];

// The Worker answers 500 for a registered page without a module entry. Keep each
// page's own layout and skip the shared site layouts above it.
const ownModules: Record<string, BridgePageModules> = Object.fromEntries(
  Object.entries<BridgePageModules>(pageModules).map(
    ([file, { page, layouts }]) => [file, { page, layouts: layouts.slice(2) }]
  )
);

async function render(
  Page: (props: {
    params: Promise<{ locale: string }>;
  }) => Promise<React.ReactElement>,
  locale: 'en' | 'vi'
) {
  const html = renderToStaticMarkup(
    await Page({ params: Promise.resolve({ locale }) })
  );
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('consent legal pages', () => {
  it('registers a page route for every consent document path', () => {
    const patterns = new Set<string>(pages.map((page) => page.pattern));
    for (const [kind] of CONSENT_PAGES)
      expect(patterns).toContain(CONSENT_DOCUMENT_PATHS[kind]);
  });

  for (const locale of ['en', 'vi'] as const) {
    for (const [kind, Page] of CONSENT_PAGES) {
      it(`${locale}/${kind}: renders the stored document`, async () => {
        const document = getConsentDocument(kind, locale);
        const page = await render(Page, locale);
        const text = page.body.textContent ?? '';
        expect(text).toContain(document.title);
        expect(text).toContain(document.highlightedWord);
        for (const section of document.sections)
          expect(text).toContain(section.title);
        expect(text).toContain(stripInternalReviewSentences(document.footer));
      });
    }

    for (const [kind] of CONSENT_PAGES) {
      it(`${locale}/${kind}: resolves through the Worker's page modules`, async () => {
        const path = CONSENT_DOCUMENT_PATHS[kind];
        const page = await resolveBridgePage<BridgePage>({
          href: locale === 'en' ? path : `/vi${path}`,
          pages,
          modules: ownModules,
        });
        expect(page).toMatchObject({ status: 200, pattern: path });
        expect(renderToStaticMarkup(page?.element)).toContain(
          getConsentDocument(kind, locale).title
        );
      });
    }

    it(`${locale}: the legal hub links every consent document`, () => {
      const page = new DOMParser().parseFromString(
        renderToStaticMarkup(<LegalHubNav locale={locale} proposed={false} />),
        'text/html'
      );
      const prefix = locale === 'en' ? '' : '/vi';
      for (const [kind] of CONSENT_PAGES)
        expect(
          page.querySelector(
            `a[href="${prefix}${CONSENT_DOCUMENT_PATHS[kind]}"]`
          )
        ).not.toBeNull();
    });
  }
});
