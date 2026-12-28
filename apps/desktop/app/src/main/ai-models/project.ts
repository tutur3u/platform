import {
  type EngineNow,
  Failed,
  LIMIT_MS,
  send,
  shaped,
} from '../engine/calls.ts';
import { projects } from '../pages/table.ts';

/** The library that Lumen opens with, as Chat finds it. Never another one. */
export async function openedProject(engine: EngineNow): Promise<string> {
  const answer = await send(
    engine,
    { method: 'GET', path: '/api/workspaces' },
    null,
    { sends: 1_024, takes: 512 * 1_024 },
    AbortSignal.timeout(LIMIT_MS)
  ).catch((error: unknown) => {
    throw error instanceof Failed ? error : new Failed('offline');
  });
  const list = shaped(() => projects(answer));
  const wanted = list.opens ?? list.root;
  const isThere = list.workspaces.some((library) =>
    library.projects.some(({ id }) => id === wanted)
  );
  if (!isThere) throw new Failed('workspace_deleted');
  return wanted;
}
