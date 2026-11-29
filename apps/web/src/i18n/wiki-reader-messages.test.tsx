// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { WikiMarkdown } from '@tuturuuu/ui/wiki/wiki-markdown';
import { wikiCalloutKinds } from '@tuturuuu/wiki-core/source';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import {
  getClientMessages,
  WIKI_READER_CLIENT_MESSAGE_PATHS,
} from './client-messages';

const base = '/workshops/edufest-2026/prep';

const markdown = [
  ...wikiCalloutKinds.map(
    (kind) => `> [!${kind.toUpperCase()}]\n> Body for ${kind}.\n`
  ),
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  '',
  '| | |',
  '|---|---|',
  '| Date | Saturday |',
  '| Venue | Hall A |',
  '',
  'See [[overview/run-of-show]] and [[overview/script#opening|the script]].',
].join('\n');

function renderReader(locale: 'en' | 'vi') {
  const errors: string[] = [];
  const messages = getClientMessages(
    locale === 'en' ? en : vi,
    WIKI_READER_CLIENT_MESSAGE_PATHS
  );
  const { container } = render(
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      onError={(error) => errors.push(error.message)}
      timeZone="UTC"
    >
      <WikiMarkdown
        hrefForPage={({ path, fragment }) =>
          `${base}/${path}${fragment ? `#wiki-heading-${fragment}` : ''}`
        }
        internalPrefixes={[base]}
        markdown={markdown}
        spaceSlug="edufest-2026-workshop"
      />
    </NextIntlClientProvider>
  );
  return { container, errors };
}

describe.each(['en', 'vi'] as const)(
  'Wiki reader outside the dashboard (%s)',
  (locale) => {
    const catalog = (locale === 'en' ? en : vi).wiki.callout;

    it('resolves every callout title and leaves no raw wiki keys', () => {
      const { container, errors } = renderReader(locale);
      expect(errors).toEqual([]);
      expect(container.textContent).not.toMatch(/\bwiki\.[a-z_]+(\.[a-z_]+)*/);
      for (const kind of wikiCalloutKinds) {
        const callout = container.querySelector(`[data-callout="${kind}"]`);
        expect(callout?.textContent).toContain(catalog[kind]);
      }
    });

    it('drops a blank table header and links pages without a locale prefix', () => {
      const { container } = renderReader(locale);
      const table = container.querySelector('table');
      expect(table?.querySelector('thead')).toBeNull();
      expect(table?.querySelector('tr')?.textContent).toContain('Date');
      const hrefs = [...container.querySelectorAll('a[href^="/"]')].map(
        (anchor) => anchor.getAttribute('href') ?? ''
      );
      expect(hrefs).toContain(`${base}/overview/run-of-show`);
      for (const href of hrefs) expect(href).not.toMatch(/^\/(?:en|vi)\//);
    });
  }
);
