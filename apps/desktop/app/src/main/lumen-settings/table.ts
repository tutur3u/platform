import { Failed, LIMIT_MS, send } from '../engine/calls.ts';
import type { ReadHost } from '../engine/reads.ts';
import { exactly } from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import {
  backupsOf,
  datasetsOf,
  deletedOf,
  historyOf,
  keepsOf,
  profileOf,
  projectsOf,
} from './values.ts';

const names = ['projects', 'datasets', 'data', 'history', 'profile'].map(
  (part) => 'lumenSettings.' + part
);
const KB = 1024;
const no = (code: string) => ({ ok: true, value: { code } }) as const;

/** The page cannot choose an engine, workspace, project or address. */
export function lumenSettings(host: ReadHost): OwnTable {
  let pending = 0;
  return {
    names,
    async run(name, values, isCurrent, page) {
      if (!names.includes(name)) return no('invalid_request');
      try {
        exactly({})(values);
      } catch {
        return no('invalid_request');
      }
      if (pending >= 8) return no('busy');
      pending++;
      try {
        const same = host.turn();
        const stay = () => {
          if (!host.isOpen() || !same() || !isCurrent() || !page.isCurrent())
            throw new Failed('cancelled');
        };
        stay();
        // Opening Settings must not start Lumen.
        const engine = host.engine();
        if (!engine) return no('not_running');
        if (engine.version !== '0.7.0') return no('other_version');
        const still = () => {
          stay();
          const now = host.engine();
          if (
            now?.origin !== engine.origin ||
            now.secret !== engine.secret ||
            now.version !== engine.version
          )
            throw new Failed('offline');
        };
        const ask = async (
          path: string,
          takes: number,
          project: string | null
        ) => {
          still();
          const raw = await send(
            engine,
            { method: 'GET', path },
            project,
            { sends: 4 * KB, takes },
            AbortSignal.timeout(LIMIT_MS)
          );
          still();
          return raw;
        };
        const readProjects = async () =>
          projectsOf(await ask('/api/workspaces', 512 * KB, null));
        // The list has to be there also when the project that opens is gone.
        // Only there can another one be chosen.
        if (name === 'lumenSettings.projects') {
          const list = await readProjects();
          const deleted = deletedOf(
            await ask('/api/deleted-projects', 512 * KB, null)
          ).projects;
          return { ok: true, value: { value: { ...list, deleted } } };
        }
        const selected = await host.project(page, engine);
        still();
        const get = (path: string, takes: number) => ask(path, takes, selected);
        const directory = await readProjects();
        const match = directory.workspaces
          .flatMap((space) => space.projects)
          .find((p) => p.id === selected);
        if (!match) return no('workspace_deleted');
        const project = { id: match.id, name: match.name };
        const read = async () => {
          switch (name) {
            case 'lumenSettings.datasets':
              return {
                project,
                datasets: datasetsOf(
                  await get('/api/collections', 16 * 1024 * KB)
                ),
              };
            case 'lumenSettings.profile':
              return {
                project,
                ...profileOf(await get('/api/mind/profile', 512 * KB)),
              };
            case 'lumenSettings.history':
              return {
                project,
                ...historyOf(await get('/api/audit', 1024 * KB)),
              };
            case 'lumenSettings.data': {
              const backups = backupsOf(await get('/api/backups', 256 * KB));
              const keeps = keepsOf(await get('/api/retention', 256 * KB));
              return { project, ...backups, keeps };
            }
            default:
              throw new Failed('invalid_request');
          }
        };
        const value = await read();
        still();
        return { ok: true, value: { value } };
      } catch (error) {
        const code = error instanceof Failed ? error.message : '';
        return no(
          [
            'workspace_deleted',
            'workspace_missing',
            'cancelled',
            'offline',
            'other_version',
          ].includes(code)
            ? code
            : 'failed'
        );
      } finally {
        pending--;
      }
    },
  };
}
