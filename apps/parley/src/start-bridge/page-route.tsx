/// <reference types="@vitejs/plugin-rsc/types" />
import './app-base';
import { createServerFn } from '@tanstack/react-start';
import { renderServerComponent } from '@tanstack/react-start/rsc';
import { resolvePageLocation } from '@tuturuuu/start-bridge/start/page-location';
import { resolveBridgePage } from '@tuturuuu/start-bridge/start/page-render';
import { createBridgePageRoute } from '@tuturuuu/start-bridge/start/page-route';
import {
  installServerActionCallback,
  runServerAction,
  type ServerActionCall,
} from '@tuturuuu/start-bridge/start/server-actions';
import { pageModules } from './page-modules.bridge.gen';
import { pages } from './page-registry.bridge.gen';

type ApiEntry = typeof import('./api-entry');

const loadPage = createServerFn({ method: 'POST' })
  .validator((href: string) => href)
  .handler(async ({ data }) => {
    const { proxy } = (await import.meta.viteRsc.loadModule(
      'rsc',
      'bridge-api'
    )) as ApiEntry;
    const page = await resolveBridgePage({
      href: await resolvePageLocation(data, {
        proxy,
        serverFnBase: '/_serverFn',
      }),
      pages,
      modules: pageModules,
    });
    if (!page) return null;
    const { element, ...document } = page;
    return { ...document, content: await renderServerComponent(element) };
  });

const callServerAction = createServerFn({
  method: 'POST',
  strict: { output: false },
})
  .validator((input: ServerActionCall) => input)
  .handler(({ data }) => runServerAction(data));
void installServerActionCallback((input) => callServerAction({ data: input }));

export const bridgePageRoute = () =>
  createBridgePageRoute({ load: (href) => loadPage({ data: href }) });
