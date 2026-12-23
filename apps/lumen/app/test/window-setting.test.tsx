import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { WindowSetting } from '../src/ui/components/window-setting';
import { I18nProvider } from '../src/ui/i18n';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
afterEach(() => restore());

function render(language: 'en' | 'vi', desktop: boolean) {
  restore();
  restore = pretendBrowser(language);
  const page = globalThis as { window?: unknown };
  const before = page.window;
  page.window = desktop ? { lumenWindow: { opening: async () => 'last' } } : {};
  try {
    return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={new QueryClient()}><WindowSetting /></QueryClientProvider></I18nProvider>);
  } finally {
    if (before === undefined) delete page.window; else page.window = before;
  }
}

test('how Lumen opens is chosen in the desktop app only, under a visible name', () => {
  for (const [language, words] of [['en', en], ['vi', vi]] as const) {
    expect(render(language, false)).toBe('');
    const html = render(language, true);
    expect(html).toContain(`aria-label="${words['opening.label']}"`);
    expect(html.replace(/<[^>]+>/g, '\n')).toContain(words['opening.label']);
  }
});
