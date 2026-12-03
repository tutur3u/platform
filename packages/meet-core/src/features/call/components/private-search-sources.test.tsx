// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import { PrivateSearchSources } from './private-search-sources';

afterEach(cleanup);

function renderGrounding(renderedContent: string) {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{
        meet: {
          call: {
            assistant_search_sources: 'Sources',
            assistant_search_suggestions: 'Google Search suggestions',
            assistant_search_grounding_unavailable: 'Search unavailable',
          },
        },
      }}
      timeZone="UTC"
    >
      <PrivateSearchSources
        grounding={{
          sources: [
            { title: 'EduFest schedule', url: 'https://example.com/event' },
          ],
          renderedContent,
        }}
      >
        <p>EduFest is on Saturday.</p>
      </PrivateSearchSources>
    </NextIntlClientProvider>
  );
}

it('renders the citation and provider suggestion together without running active markup', () => {
  renderGrounding(
    [
      '<style>.chip { color: #000; }</style>',
      '<style>@import "https://example.com/style";</style>',
      '<a class="chip" onclick="doSomething()" href="https://www.google.com/search?q=EduFest">EduFest</a>',
      '<script>doSomething()</script>',
      '<a href="https://example.com/unsafe">Bad destination</a>',
    ].join('')
  );
  expect(screen.getByText('EduFest is on Saturday.')).toBeDefined();
  expect(
    screen.getByRole('link', { name: 'EduFest schedule' }).getAttribute('href')
  ).toBe('https://example.com/event');
  const suggestions = screen.getByRole('group', {
    name: 'Google Search suggestions',
  }).shadowRoot;
  expect(suggestions?.querySelector('a')?.getAttribute('href')).toBe(
    'https://www.google.com/search?q=EduFest'
  );
  expect(suggestions?.querySelector('a')?.getAttribute('onclick')).toBeNull();
  expect(suggestions?.querySelectorAll('a')).toHaveLength(1);
  expect(suggestions?.querySelectorAll('style')).toHaveLength(1);
  expect(suggestions?.querySelector('script')).toBeNull();
});

it('withholds the grounded result if the suggestion cannot be displayed', () => {
  renderGrounding('<a href="javascript:doSomething()">Broken link</a>');
  expect(screen.getByText('Search unavailable')).toBeDefined();
  expect(screen.queryByText('EduFest is on Saturday.')).toBeNull();
});
