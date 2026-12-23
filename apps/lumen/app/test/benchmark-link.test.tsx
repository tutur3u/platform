import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GuideProvider } from '../src/ui/components/guide-provider';
import { GuideView } from '../src/ui/components/guide-view';
import { ModelsSettings } from '../src/ui/components/models-settings';
import { I18nProvider } from '../src/ui/i18n';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
beforeAll(() => { restore = pretendBrowser('en'); });
afterAll(() => restore());

async function render(part: ReactNode) {
  const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={new QueryClient()}><TooltipProvider><RouterProvider router={router as never} /></TooltipProvider></QueryClientProvider></I18nProvider>);
}

test.each([['Models', <ModelsSettings key="models" keys={false} />], ['Guide', <GuideProvider key="guide"><GuideView /></GuideProvider>]] as const)('%s leads to our tests', async (_, part) => {
  expect(await render(part)).toMatch(/<a [^>]*href="\/benchmark"[^>]*>Model test results/);
});
