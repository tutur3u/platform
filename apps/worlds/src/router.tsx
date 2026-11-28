import { createRouter } from '@tanstack/react-router';
import { WORLDS_BASE_PATH } from './mount.ts';
import { routeTree } from './routeTree.gen';

export function getRouter() {
  return createRouter({ basepath: WORLDS_BASE_PATH, routeTree });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
