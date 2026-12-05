import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { type RenderResult, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider } from '../i18n';
import { createFixturePorts } from '../lib/ports/fixture-ports';
import {
  createResearchQueryClient,
  ResearchDataProvider,
} from '../lib/ports/provider';
import type { ResearchPorts } from '../lib/ports/types';

export const PARAMS = { locale: 'en', wsId: 'personal', projectId: 'lumen' };

/** Renders one screen inside the router, copy and data providers it uses. */
export function renderScreen(
  screen: ReactNode,
  {
    locale = 'en' as const,
    now,
  }: { locale?: 'en' | 'vi'; now?: () => number } = {}
): RenderResult & { ports: ResearchPorts } {
  const ports = createFixturePorts({ now });
  const rootRoute = createRootRoute({
    component: () => (
      <I18nProvider locale={locale}>
        <ResearchDataProvider
          ports={ports}
          client={createResearchQueryClient()}
        >
          {screen}
        </ResearchDataProvider>
      </I18nProvider>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  return { ports, ...render(<RouterProvider router={router as never} />) };
}
