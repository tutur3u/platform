/**
 * Access class of every Research server function. The access matrix calls
 * each gated one with every denial case, and the gate-order scan requires
 * each gated handler to start with `requireAccess`. A server function in no
 * class fails both tests.
 */
import { PROJECT_ID } from './access-harness-fake';

/**
 * Every gated server function with the input that names a workspace. A new
 * server function fails the inventory test below until it is listed here.
 */
export const GATED_SERVER_FUNCTIONS: Record<
  string,
  (wsId: string) => { data?: unknown }
> = {
  loadWorkspaceProjects: (wsId) => ({ data: { wsId } }),
  loadProject: (wsId) => ({ data: { wsId, projectId: PROJECT_ID } }),
  loadProjectHome: (wsId) => ({ data: { wsId, projectId: PROJECT_ID } }),
  loadProjectSettings: (wsId) => ({ data: { wsId, projectId: PROJECT_ID } }),
};
/** Server functions that read no workspace data, with the reason. */
export const PUBLIC_SERVER_FUNCTIONS: Record<string, string> = {
  loadLocale: 'reads only the locale cookie and Accept-Language',
};
/** Signed-in landing: checks access per candidate workspace. */
export const LANDING_SERVER_FUNCTIONS = ['loadLandingWorkspace'];
