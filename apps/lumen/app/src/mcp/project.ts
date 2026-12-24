import { parseArgs } from 'node:util';
import { type AppOptions, type FirstProject, openProject } from '../app';
import { RelationshipStore } from '../db/relationships';
import { LumenError } from '../errors';
import { KeyReads } from '../secrets/key-reads';
import { Studio } from '../studio/service';
import { Catalog, type LocalProject } from '../workspaces/catalog';

export type WithData = <T>(action: () => Promise<T>) => Promise<T>;
export interface Access {
  project?: string;
  write: boolean;
  provider: boolean;
}

export function parseAccess(args: string[]): Access {
  try {
    const { values, tokens } = parseArgs({
      args, tokens: true, strict: true, allowPositionals: false,
      options: { project: { type: 'string' }, 'allow-write': { type: 'boolean' }, 'allow-provider': { type: 'boolean' } },
    });
    const names = tokens.map((token) => token.kind === 'option' ? token.name : '');
    if (new Set(names).size !== names.length || names.includes('') ||
        (values.project !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(values.project))) {
      throw new LumenError('invalid_request');
    }
    return Object.freeze({ project: values.project, write: !!values['allow-write'], provider: !!values['allow-provider'] });
  } catch {
    throw new LumenError('invalid_request', 400, 'Usage: lumen mcp [--project ID] [--allow-write] [--allow-provider]');
  }
}

/** The person did not let connected programs use a project that stays on this computer. */
export const NOT_ALLOWED = 'programs_not_allowed';

type Services = Pick<ReturnType<typeof openProject>, 'store' | 'generation' | 'audit'>;
export interface Context extends Services {
  project: LocalProject;
  workspace: string;
  access: Access;
  relationships: RelationshipStore;
  studio: Studio;
  signal: AbortSignal;
}

export type RunInProject = <T>(signal: AbortSignal, run: (context: Context) => Promise<T>) => Promise<T>;

/**
 * Pin the first resolved ID. Close before releasing the upgrade lock, including on failure.
 * Every call opens the data folder anew, but the keys read from it stay for the life of this process.
 * After a refusal the system is not asked again until the client starts another one.
 */
export function bindProject(home: string, access: Access, withData: WithData, options: AppOptions = {}): RunInProject {
  let selected = access.project;
  const reads = new Map<string, KeyReads>();
  const open = (folder: string, first?: FirstProject) => {
    if (!reads.has(folder)) reads.set(folder, new KeyReads(true));
    return openProject(folder, { ...options, keyReads: reads.get(folder) }, first);
  };
  return (signal, run) => withData(async () => {
    signal.throwIfAborted();
    const root = open(home);
    try {
      const catalog = new Catalog(root.db, home);
      selected ??= catalog.root;
      // A program that was not told which project to use must not end up in another one.
      if (selected === catalog.root && catalog.firstDeleted()) throw new LumenError('workspace_deleted', 410, 'This project is in Recently deleted. Name another one with --project ID.');
      if (selected === catalog.root) catalog.keepFirst();
      const folder = catalog.folder(selected);
      const workspace = catalog.list().workspaces.find((ws) => ws.projects.some((p) => p.id === selected));
      const project = workspace?.projects.find((p) => p.id === selected);
      if (!project || !workspace) throw new LumenError('workspace_missing');
      const app = selected === catalog.root ? root : open(folder, { store: root.store, secrets: root.secrets, home });
      try {
        signal.throwIfAborted();
        const { store, generation, audit } = app;
        // Asked here, where every tool passes, and before anything is read. The project was opened for this call, so a change counts from the next one.
        if (!store.shared!.programsMay) throw new LumenError(NOT_ALLOWED, 403, `The project “${project.name}” stays on this Mac, so connected programs may not use it. Only the person can allow that: in Lumen, open this project, then Settings, Models, “Let connected programs use this project”.`);
        return await run({
          store, generation, audit, project, workspace: workspace.name, access, signal,
          relationships: new RelationshipStore(store.db, store.links), studio: new Studio(store),
        });
      } finally {
        if (app !== root) app.close();
      }
    } finally {
      root.close();
    }
  });
}
