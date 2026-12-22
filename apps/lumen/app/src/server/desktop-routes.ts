import type { Store } from '../db/store';
import type { DesktopState } from '../desktop/install';
import type { DesktopAction, DesktopRunner } from '../desktop/runtime';
import { LumenError } from '../errors';
import type { Route } from './router';

export type DesktopStatus = { state: DesktopState; offer: boolean };
const notice = 'desktop.setupNotice';
export const desktopNoticePending = (store: Store) => store.getSetting(notice) === 'pending';

// Upgrade runs setup even with --no-restart. Remember the offer until the
// first eligible tab, across restarts, port changes and project switches.
export function prepareDesktopNotice(store: Store, upgrading: boolean, skipped: boolean, hasReceipt: boolean) {
  const previous = store.getSetting(notice);
  if (previous === 'seen') return;
  // An ordinary installer runs setup before deciding whether to install.
  // With no subsequent receipt, respect its decision to omit the launcher.
  if (!upgrading || skipped) store.setSetting(notice, 'skipped');
  else if (previous !== 'skipped' || hasReceipt) store.setSetting(notice, 'pending');
}

export function desktopRoutes(
  run: DesktopRunner, store: Store, validateProject: (id: string) => void,
): Route[] {
  let busy = false;
  const route = (action: DesktopAction): Route => ({
    method: 'POST',
    path: '/api/desktop/' + action,
    optionalBody: true,
    bodyLimit: 256,
    async handle({ project, body, query }): Promise<DesktopStatus> {
      if (query.size || Object.keys(body).length) throw new LumenError('invalid_request');
      if (project !== undefined) validateProject(project);
      if (busy) throw new LumenError('desktop_busy', 409);
      busy = true;
      try {
        const state = await run(action);
        const disabled = state === 'disabled' || state === 'unsupported';
        if (action === 'install' && disabled) throw new LumenError('desktop_disabled', 409);
        if (action === 'install' && state === 'conflict') throw new LumenError('desktop_conflict', 409);
        const pending = !disabled && desktopNoticePending(store);
        const offer = pending && action === 'status' && (state === 'missing' || state === 'repair');
        if (pending) store.setSetting(notice, offer ? 'seen' : null);
        return { state, offer };
      } catch (error) {
        // Never forward native tool output, paths or lock details to a tab.
        const code = error instanceof LumenError ? error.code : '';
        if (code === 'key_file_busy') throw new LumenError('desktop_busy', 409);
        if (code === 'desktop_conflict' || code === 'desktop_disabled') throw new LumenError(code, 409);
        throw new LumenError('desktop_failed', 500);
      } finally {
        busy = false;
      }
    },
  });
  return [route('status'), route('install')];
}
