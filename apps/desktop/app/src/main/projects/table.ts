import type { Language } from '../../page/dates.ts';
import { YES } from '../chat/words.ts';
import {
  Declined,
  Failed,
  LIMIT_MS,
  type Request,
  send,
  shaped,
} from '../engine/calls.ts';
import type { EngineHost } from '../engine/host.ts';
import { deletedOf, directoryOf } from '../lumen-settings/values.ts';
import {
  type Check,
  exactly,
  list,
  only,
  Refused,
  whole,
  words,
} from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { type Question, removalQuestion } from './words.ts';

export type ProjectsHost = Pick<
  EngineHost,
  'engine' | 'isOpen' | 'turn' | 'maySend'
> & {
  /** The number of the button. Zero when the window is gone or the app locks. */
  ask(question: Question): Promise<number>;
  language(): Language;
  /** Saves what is typed in the pages. False if that did not work. */
  save(): Promise<boolean>;
  /** Another project opens now. No page may go on with the one before it. */
  moved(): void;
};

const KB = 1_024;
/** Each was compared with these requests by hand. So is the next one. */
const VERSIONS = ['0.7.0'];
const id = words(36, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
/** The engine's own rule. Said here too, so that nothing is sent for a typo. */
const NAME_LENGTH = 72;
const HIDDEN = /[\p{Cc}\p{Cf}]/u;

const FROM_PAGE = {
  'projects.create': exactly({ workspace: id, name: words(400) }),
  'projects.rename': exactly({ id, name: words(400) }),
  'projects.open': exactly({ id }),
  'projects.delete': exactly({ id }),
  'projects.restore': exactly({ id }),
} satisfies Record<string, Check>;
type Name = keyof typeof FROM_PAGE;
const NAMES = Object.keys(FROM_PAGE) as Name[];

/** What a page may hear. Anything else is only said to have failed. */
const CODES = new Set([
  ...['busy', 'cancelled', 'limit_reached', 'not_running', 'offline'],
  ...['other_version', 'project_changed', 'project_unavailable'],
  ...['unknown', 'unsaved'],
  ...['workspace_duplicate', 'workspace_invalid_name', 'workspace_last'],
  'workspace_missing',
]);
const contentsOf = only({
  records: whole(),
  chats: whole(),
  memories: whole(),
}) as Check<{ records: number; chats: number; memories: number }>;
const made = only({ id });
const gone = only({ ids: list(id, 1, 1) });
const agreed = only({
  ok: (value) => {
    if (value !== true) throw new Refused();
  },
});

const cleanName = (typed: unknown): string => {
  const name = String(typed).trim().normalize('NFC');
  if (!name || name.length > NAME_LENGTH || HIDDEN.test(name))
    throw new Failed('workspace_invalid_name');
  return name;
};

/**
 * Projects, for Settings alone. A page names a project by the id that the engine
 * lists, and every id is looked up again before anything is sent. What deletes
 * one is asked over the window, never in the page.
 */
export function createProjectsTable(host: ProjectsHost): OwnTable {
  /** One change at a time. Two could decide about the same list. */
  let isBusy = false;

  const run = async (
    name: Name,
    given: Record<string, unknown>,
    isCurrent: () => boolean
  ) => {
    const isSame = host.turn();
    const stay = () => {
      if (!host.isOpen() || !isCurrent() || !isSame())
        throw new Failed('cancelled');
    };
    stay();
    // Settings has a button that starts it. Nothing here does.
    const engine = host.engine();
    if (!engine) throw new Failed('not_running');
    if (!VERSIONS.includes(engine.version)) throw new Failed('other_version');
    const still = () => {
      stay();
      const now = host.engine();
      if (now?.origin !== engine.origin || now.secret !== engine.secret)
        throw new Failed('offline');
    };
    const ask = async (request: Request) => {
      // No project is named with it: the list belongs to all of them.
      const answer = await send(
        engine,
        request,
        null,
        { sends: 4 * KB, takes: 512 * KB },
        AbortSignal.timeout(LIMIT_MS)
      );
      still();
      return answer;
    };
    const get = (path: string) => ask({ method: 'GET', path });
    /**
     * Once it was sent, only the engine's own no says that nothing changed.
     * Every other end is one that nobody knows. `last` looks once more, with
     * no other wait between it and the request.
     */
    const change = async <Value>(
      request: Request,
      check: Check<Value>,
      last?: () => Promise<void>
    ) => {
      if (!(await host.maySend())) throw new Failed('failed');
      still();
      await last?.();
      still();
      try {
        return check(await ask(request));
      } catch (error) {
        if (error instanceof Declined) throw error;
        throw new Failed('unknown');
      }
    };

    const directory = async () => {
      const answer = await get('/api/workspaces');
      return shaped(() => directoryOf(answer));
    };
    type Directory = Awaited<ReturnType<typeof directory>>;
    const projectsIn = ({ workspaces }: Directory) =>
      workspaces.flatMap((space) =>
        space.projects.map((project) => ({ ...project, workspace: space.name }))
      );
    const find = (all: Directory, wanted: unknown) => {
      const found = projectsIn(all).find((one) => one.id === wanted);
      if (!found) throw new Failed('workspace_missing');
      return found;
    };
    const deleted = async () => {
      const answer = await get('/api/deleted-projects');
      return shaped(() => deletedOf(answer));
    };
    const start = (project: string) =>
      change(
        { method: 'POST', path: '/api/workspaces/start', body: { project } },
        agreed
      );
    const saved = async () => {
      if (!(await host.save())) throw new Failed('unsaved');
      still();
    };
    /**
     * Runs a change after which another project may open, and tells the pages if
     * one does or if nobody knows. With none left to open, the first in the list
     * is chosen, so that the pages never stand on a project that is gone. The
     * pages may be loaded anew by it, so what is typed is saved before.
     */
    const follow = async (before: Directory, act: () => Promise<unknown>) => {
      try {
        await act();
      } catch (error) {
        if (error instanceof Failed && error.message === 'unknown')
          host.moved();
        throw error;
      }
      try {
        let now = await directory();
        const [next] = projectsIn(now);
        if (now.opens === null && next) {
          await start(next.id);
          now = await directory();
        }
        if (now.opens !== before.opens) host.moved();
      } catch {
        // The change itself is made. The pages look for themselves.
        host.moved();
      }
    };

    switch (name) {
      case 'projects.create': {
        const typed = cleanName(given.name);
        const { workspaces } = await directory();
        if (!workspaces.some((space) => space.id === given.workspace))
          throw new Failed('workspace_missing');
        const body = { name: typed, workspaceId: given.workspace };
        await change({ method: 'POST', path: '/api/workspaces', body }, made);
        return;
      }
      case 'projects.rename': {
        const typed = cleanName(given.name);
        // The engine renames a workspace by the same request. This one doesn't.
        const project = find(await directory(), given.id);
        if (project.name === typed) return;
        await change(
          {
            method: 'PATCH',
            path: `/api/workspaces/${project.id}`,
            body: { name: typed },
          },
          made
        );
        return;
      }
      case 'projects.open': {
        const before = await directory();
        const project = find(before, given.id);
        if (before.opens === project.id) return;
        await saved();
        const lost = () => {
          host.moved();
          throw new Failed('unknown');
        };
        await start(project.id).catch((error: unknown) => {
          if (error instanceof Failed && error.message === 'unknown') lost();
          throw error;
        });
        const now = await directory().catch(lost);
        if (now.opens === project.id) return host.moved();
        // Its files are missing, so the engine opens another one. The choice
        // goes back, or this one would open by itself once they are there. It
        // is back only once the directory says so. It isn't tried again.
        const back = await start(before.chosen).then(directory).catch(lost);
        if (back.chosen !== before.chosen) lost();
        if (back.opens !== before.opens) host.moved();
        throw new Failed('project_unavailable');
      }
      case 'projects.delete': {
        const read = async () => {
          const all = await directory();
          // Also what keeps the id of a whole workspace from being deleted.
          const project = find(all, given.id);
          if (projectsIn(all).length < 2) throw new Failed('workspace_last');
          const answer = await get(`/api/workspaces/${project.id}/contents`);
          const holds = shaped(() => contentsOf(answer));
          return { all, project, holds };
        };
        const { all, project, holds } = await read();
        const { days } = await deleted();
        const answer = await host.ask(
          removalQuestion(
            {
              ...holds,
              name: project.name,
              workspace: project.workspace,
              days: project.id === all.root ? null : days,
              isInUse: project.id === all.opens,
            },
            host.language()
          )
        );
        if (answer !== YES) throw new Failed('cancelled');
        still();
        await saved();
        const said = (one: Awaited<ReturnType<typeof read>>) =>
          JSON.stringify([one.project, one.holds, one.all.opens]);
        // The yes was for what the question named.
        const compare = async () => {
          if (said(await read()) !== said({ all, project, holds }))
            throw new Failed('project_changed');
        };
        await follow(all, () =>
          change(
            {
              method: 'POST',
              path: `/api/workspaces/${project.id}/delete`,
              body: { name: project.name },
            },
            gone,
            compare
          )
        );
        return;
      }
      case 'projects.restore': {
        const before = await directory();
        const { projects } = await deleted();
        if (!projects.some((one) => one.id === given.id))
          throw new Failed('workspace_missing');
        // One that was chosen before it was deleted opens again.
        await saved();
        const path = `/api/deleted-projects/${given.id}/restore`;
        await follow(before, () =>
          change({ method: 'POST', path, body: {} }, made)
        );
        return;
      }
    }
  };

  return {
    names: NAMES,
    // Each of them changes something, so each begins with the person.
    afterClick: NAMES,
    // Nothing is sent any more once the person has left Projects.
    inPlace: NAMES,
    asks: ['projects.delete'],
    async run(given, value, isCurrent) {
      const no = (code: string) => ({ ok: true, value: { code } }) as const;
      const name = NAMES.find((known) => known === given);
      if (!name) return { ok: false, why: 'failed' };
      let values: Record<string, unknown>;
      try {
        values = FROM_PAGE[name](value);
      } catch {
        return no('invalid_request');
      }
      if (isBusy) return no('busy');
      isBusy = true;
      try {
        await run(name, values, isCurrent);
        return { ok: true, value: { value: null } };
      } catch (error) {
        // Nothing was sent if it is no `Failed`, or the engine isn't there.
        const code = error instanceof Failed ? error.message : 'offline';
        // A name that changed meanwhile is the only way to this one.
        if (code === 'workspace_confirm') return no('project_changed');
        return no(CODES.has(code) ? code : 'failed');
      } finally {
        isBusy = false;
      }
    },
  };
}
