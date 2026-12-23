import type { Database } from 'bun:sqlite';
import { recordOrLog, recordOrThrow } from '../audit/record';
import type { AuditStore } from '../audit/store';
import type { Logger } from '../logs/logger';
import { LumenError } from '../errors';
import { withAudit } from '../server/insights-routes';
import type { Route } from '../server/router';
import type { Preferences } from '../preferences';
import { changePreferences } from './audit';
import type { Catalog } from './catalog';
import { ProjectNotes } from './notes';
import { forgetSettings } from './project-settings';
import { KEEP_DAYS, type ProjectTrash } from './trash';

type Project = { routes: Route[]; close: () => void };

/**
 * Resolve every operation from its tab's project, including streams, downloads, audio and audit writes.
 * Changes to projects and preferences go to the audit of the first project. Its database always stays, so they outlive the others.
 */
export function projectRoutes(catalog: Catalog, trash: ProjectTrash, preferences: Preferences, root: Project & { stop: () => void; db: Database; audit: AuditStore; logger: Logger }, open: (home: string) => Project) {
  const rootId = catalog.root;
  const opened = new Map<string, Project>();
  /** Ends the requests of a project that are still running when it is deleted, such as an answer with several steps. */
  const running = new Map<string, AbortController>();
  /** The first project's own work, from the start of Lumen until it is deleted. When it comes back it opens like any other. */
  let working = !catalog.firstDeleted();
  const halt = (id: string) => {
    running.get(id)?.abort();
    running.delete(id);
    if (id === rootId && working) {
      working = false;
      root.stop();
    }
    const app = opened.get(id);
    opened.delete(id);
    app?.close();
  };
  const notes = new ProjectNotes(root.db, catalog);
  const record = recordOrLog(root.audit, root.logger);
  const choices: Route[] = [
    { method: 'GET', path: '/api/preferences', handle: () => preferences.read() },
    { method: 'PATCH', path: '/api/preferences', handle: ({ body }) => changePreferences(preferences, { append: recordOrThrow(root.audit, root.logger) }, body, (ids) => trash.gone(ids)) },
  ];
  const directory = withAudit([
    { method: 'GET', path: '/api/workspaces', handle: ({ project, query }) => notes.directory(project ?? rootId, query.has('window')) },
    { method: 'POST', path: '/api/workspaces', bodyLimit: 2048, handle: ({ body }) => catalog.create(body) },
    { method: 'PATCH', path: '/api/workspaces/:id', bodyLimit: 1024, handle: ({ params, body }) => catalog.rename(params.id!, body) },
    { method: 'POST', path: '/api/workspaces/:id/move', bodyLimit: 1024, handle: ({ params, body }) => { catalog.move(params.id!, body); return { ok: true }; } },
    { method: 'GET', path: '/api/workspaces/:id/contents', handle: ({ params }) => trash.contents(params.id!) },
    {
      method: 'POST', path: '/api/workspaces/:id/delete', bodyLimit: 1024,
      handle: ({ params, body }) => {
        const ids = trash.remove(params.id!, body.name);
        // Off the list first, so no request can open it again while its work stops.
        for (const id of ids) halt(id);
        // A whole workspace takes its projects with it, so each of them gets a line too.
        for (const id of ids) {
          if (id !== params.id) record({ actor: 'user', action: 'POST /api/workspaces/:id/delete', entity: id, beforeRef: `workspace:${params.id}`, outcome: 'accepted' });
        }
        return { ids };
      },
    },
    { method: 'GET', path: '/api/deleted-projects', handle: () => {
      const first = catalog.firstDeleted();
      return { days: KEEP_DAYS, projects: [...first ? [{ ...first, first: true }] : [], ...trash.list()] };
    } },
    { method: 'POST', path: '/api/deleted-projects/:id/restore', bodyLimit: 64, handle: ({ params }) => trash.restore(params.id!) },
    { method: 'DELETE', path: '/api/deleted-projects/:id', handle: async ({ params }) => {
      await trash.erase(params.id!);
      forgetSettings(preferences, root.logger, params.id!);
      return { ok: true };
    } },
  ], root.audit, root.logger, () => undefined, true);
  const routes = root.routes.map((route): Route => ({
    ...route,
    handle(request) {
      const id = request.project ?? rootId;
      if (id === rootId && catalog.firstDeleted()) {
        halt(rootId);
        // An update asks these two, without naming a project, to see that Lumen works. Neither says anything about the project.
        if (request.project === undefined && route.method === 'GET') {
          if (route.path === '/api/meta') return route.handle(request);
          if (route.path === '/api/collections') return [];
        }
        // A tab that still shows the deleted project must never reach another one.
        throw new LumenError('workspace_deleted', 410);
      }
      if (!running.has(id)) running.set(id, new AbortController());
      const { signal } = running.get(id)!;
      const asked = { ...request, signal: request.signal ? AbortSignal.any([request.signal, signal]) : signal };
      if (id === rootId && working) return route.handle(asked);
      let app = opened.get(id);
      if (!app) {
        const folder = catalog.folder(id);
        app = open(folder);
        opened.set(id, app);
      }
      const operation = app.routes.find((entry) => entry.path === route.path && entry.method === route.method);
      if (!operation) throw new LumenError('not_found', 404);
      return operation.handle(asked);
    },
  }));
  return {
    rootProjectId: rootId,
    /** Where the main address leads while the first project is deleted. */
    startPath: () => {
      const id = catalog.firstDeleted() && notes.last();
      return id ? `/project/${id}` : undefined;
    },
    firstDeleted: () => Boolean(catalog.firstDeleted()),
    routes: [...choices, ...directory, ...routes],
    close() {
      try { for (const app of opened.values()) app.close(); }
      finally { opened.clear(); root.close(); }
    },
  };
}
