import { parseArgs } from 'node:util';
import { type AppOptions, openProject } from '../app';
import { RelationshipStore } from '../db/relationships';
import { LumenError } from '../errors';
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

/** Pin the first resolved ID. Close before releasing the upgrade lock, including on failure. */
export function bindProject(home: string, access: Access, withData: WithData, options: AppOptions = {}): RunInProject {
  let selected = access.project;
  return (signal, run) => withData(async () => {
    signal.throwIfAborted();
    const root = openProject(home, options);
    try {
      const catalog = new Catalog(root.db, home);
      selected ??= catalog.root;
      const folder = catalog.folder(selected);
      const workspace = catalog.list().workspaces.find((ws) => ws.projects.some((p) => p.id === selected));
      const project = workspace?.projects.find((p) => p.id === selected);
      if (!project || !workspace) throw new LumenError('workspace_missing');
      const app = selected === catalog.root ? root : openProject(folder, options);
      try {
        signal.throwIfAborted();
        const { store, generation, audit } = app;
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
