// @vitest-environment node
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vi_ from '../../../messages/vi.json';

const root = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('next/root-params', () => ({ locale: async () => root.locale }));
vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('nuqs/adapters/next/app', () => ({
  NuqsAdapter: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@tuturuuu/satellite/providers', () => ({
  Providers: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@tuturuuu/utils/common/nextjs', () => ({
  font: { className: 'font' },
  generateCommonMetadata: vi.fn(),
}));
vi.mock('@/i18n/routing', () => ({ supportedLocales: ['en', 'vi'] }));
vi.mock('@tuturuuu/meet-core/styles.css', () => ({}));
vi.mock('@tuturuuu/ui/globals.css', () => ({}));

it.each([
  { locale: 'en', labels: en.meet.toaster },
  { locale: 'vi', labels: vi_.meet.toaster },
])(
  'names the toast region from the $locale bundle',
  async ({ locale, labels }) => {
    root.locale = locale;
    const { default: Layout } = await import('./layout');
    const html = renderToStaticMarkup(
      await Layout({ children: null, params: Promise.resolve({ locale }) })
    );
    const region = html.match(/<section[^>]*aria-label="([^"]*)"/)?.[1];
    expect(region?.startsWith(labels.region)).toBe(true);
  }
);
