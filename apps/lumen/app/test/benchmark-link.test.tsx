import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GuideProvider } from '../src/ui/components/guide-provider';
import { GuideView } from '../src/ui/components/guide-view';
import { ModelsSettings } from '../src/ui/components/models-settings';
import { SidebarFoot } from '../src/ui/components/sidebar-foot';
import { I18nProvider } from '../src/ui/i18n';
import { enBenchmark } from '../src/ui/i18n/en-benchmark';
import { viBenchmark } from '../src/ui/i18n/vi-benchmark';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
beforeAll(() => { restore = pretendBrowser('en'); });
afterAll(() => restore());

async function render(part: ReactNode) {
  const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={new QueryClient()}><TooltipProvider><RouterProvider router={router as never} /></TooltipProvider></QueryClientProvider></I18nProvider>);
}

test.each([['open', false], ['closed', true]] as const)('the last row of the sidebar leads to it from an icon beside Settings when %s', async (_, compact) => {
  const html = await render(<SidebarFoot compact={compact} onSettings={() => {}} onNavigate={() => {}} />);
  const links = [...html.matchAll(/<a [^>]*href="\/benchmark"[^>]*>(.*?)<\/a>/gs)];
  expect(links).toHaveLength(1);
  // Only an icon to see, so the name has to be there for everyone who cannot see it.
  expect(links[0]![0]).toContain('aria-label="Benchmarks"');
  expect(links[0]![1]!.split(/<[^>]+>/).join('')).toBe('');
  // Read and reached in the order they stand on the screen: above Settings in the rail, else at its right. The sign for running work is at the far end.
  const order = [...html.matchAll(/<(?:a|button) [^>]*aria-label="([^"]+)"/g)].map(([, name]) => name!.split(':')[0]);
  expect(order).toEqual(compact ? ['Activity', 'Benchmarks', 'Settings'] : ['Settings', 'Benchmarks', 'Activity']);
});

test('words for what models cost and how fast they are lead to Usage in Search', () => {
  for (const words of [enBenchmark['bench.keywords'], viBenchmark['bench.keywords']]) expect(words).not.toMatch(/cost|speed|chi phí|tốc độ/);
});

test('Help leads to our tests, and Settings > Models no longer does', async () => {
  expect(await render(<GuideProvider><GuideView /></GuideProvider>)).toMatch(/<a [^>]*href="\/benchmark"[^>]*>Benchmarks/);
  expect(await render(<ModelsSettings keys={false} />)).not.toContain('/benchmark');
});
