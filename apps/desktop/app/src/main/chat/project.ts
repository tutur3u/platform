import type { EngineNow, Page } from '../pages/bridge.ts';
import { type Projects, projects } from '../pages/table.ts';
import { Failed, LIMIT_MS, send, shaped } from './engine.ts';

const KB = 1_024;

/** Which project a page of Chat belongs to. */
export function createProjects(engineNow: () => EngineNow) {
  /** The first project that a page found stays its project. */
  const first = new WeakMap<Page, string>();
  /** The same while Lumen is asked for it, so that this is asked only once. */
  const finding = new WeakMap<Page, Promise<string>>();

  const projectOf = async (page: Page, engine: EngineNow) => {
    const old = first.get(page);
    if (old) return old;
    const now =
      finding.get(page) ??
      findProject(page, engine).finally(() => finding.delete(page));
    finding.set(page, now);
    return now;
  };
  const findProject = async (page: Page, engine: EngineNow) => {
    const answer = await send(
      engine,
      { method: 'GET', path: '/api/workspaces' },
      null,
      { sends: KB, takes: 512 * KB },
      AbortSignal.timeout(LIMIT_MS)
    );
    const list: Projects = shaped(() => projects(answer));
    const wanted = list.opens ?? list.root;
    const isThere = list.workspaces.some((library) =>
      library.projects.some(({ id }) => id === wanted)
    );
    if (!isThere) throw new Failed('workspace_deleted');
    const now = engineNow();
    if (now !== engine) throw new Failed('offline');
    first.set(page, wanted);
    return wanted;
  };

  return { first, projectOf };
}
