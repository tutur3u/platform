import { createRouter } from '@tanstack/react-router';
import { platformWorldsData, provideWorldsData } from './lib/worlds-data.ts';
import { WORLDS_BASE_PATH } from './mount.ts';
import { routeTree } from './routeTree.gen';

export function getRouter() {
  // Data loaders run only in the browser, where the platform clients reach
  // the same-origin Web APIs with the viewer's session.
  if (typeof window !== 'undefined') provideWorldsData(platformWorldsData);
  return createRouter({ basepath: WORLDS_BASE_PATH, routeTree });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
