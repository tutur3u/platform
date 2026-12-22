import { LumenError } from '../errors';
import type { Route } from '../server/router';
import type { Catalog } from './catalog';

type Project = { routes: Route[]; close: () => void };

/** Resolve every operation from its tab's project, including streams, downloads, audio and audit writes. */
export function projectRoutes(catalog: Catalog, root: Project, open: (home: string) => Project) {
  const opened = new Map<string, Project>();
  const rootId = catalog.root;
  const directory: Route[] = [
    { method: 'GET', path: '/api/workspaces', handle: ({ project }) => catalog.list(project ?? rootId) },
    { method: 'POST', path: '/api/workspaces', bodyLimit: 2048, handle: ({ body }) => catalog.create(body) },
    { method: 'PATCH', path: '/api/workspaces/:id', bodyLimit: 1024, handle: ({ params, body }) => catalog.rename(params.id!, body) },
  ];
  const routes = root.routes.map((route): Route => ({
    ...route,
    handle(request) {
      const id = request.project ?? rootId;
      if (id === rootId) return route.handle(request);
      let app = opened.get(id);
      if (!app) {
        const folder = catalog.folder(id);
        app = open(folder);
        opened.set(id, app);
      }
      const operation = app.routes.find((entry) => entry.path === route.path && entry.method === route.method);
      if (!operation) throw new LumenError('not_found', 404);
      return operation.handle(request);
    },
  }));
  return {
    rootProjectId: rootId,
    routes: [...directory, ...routes],
    close() {
      try { for (const app of opened.values()) app.close(); }
      finally { opened.clear(); root.close(); }
    },
  };
}
