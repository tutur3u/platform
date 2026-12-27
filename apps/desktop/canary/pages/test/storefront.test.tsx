import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { en, vi } from '../src/ui/app/texts/storefront';
import { I18nProvider } from '../src/ui/i18n';
import { StorefrontView } from '../src/ui/routes/storefront';
import { pretendApp } from './pretend-app';

pretendApp('apps.openShop');

const draw = (typed?: string) =>
  renderToString(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <StorefrontView typed={typed} />
      </QueryClientProvider>
    </I18nProvider>
  );
/** The tag of the button that opens the shop. */
const button = (html: string) =>
  /<button[^>]*type="submit"[^>]*>/.exec(html)?.[0] ?? '';

test('the page says which shop opens before the click', () => {
  for (const typed of [
    'my-shop',
    'My-Shop',
    'https://store.tuturuuu.com/my-shop?utm=1',
  ]) {
    const html = draw(typed);
    expect(html).toContain('This opens the shop “my-shop”.');
    expect(button(html)).not.toContain('disabled=""');
  }
});

test('any other link, and what is no name, opens nothing and says so', () => {
  for (const [typed, says] of [
    ['https://example.com/my-shop', 'storefront.other-link'],
    ['a', 'storefront.no-name'],
    ['orders', 'storefront.no-name'],
    ['', 'storefront.hint'],
  ] as const) {
    const html = draw(typed);
    expect(html).toContain(en[says]);
    expect(button(html)).toContain('disabled=""');
    expect(html).toContain(en['storefront.demo']);
  }
});

test('both languages say the same things', () => {
  expect(Object.keys(vi)).toEqual(Object.keys(en));
});
