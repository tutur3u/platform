import type { ComponentType } from 'react';
import type { Source } from '../../../../src/shared/places/contract.ts';

/**
 * What an app shows for a workspace, one line for each. It gets its place from
 * the window. Whether it opens, and whether it may save, says its
 * mode in src/shared/places/modes.ts.
 */
export const WORKSPACE_PAGES: Readonly<
  Record<string, () => Promise<ComponentType<{ source: Source }>>>
> = {
  contacts: () => import('../routes/contacts').then((it) => it.ContactsView),
  cms: () => import('../routes/cms').then((it) => it.CmsView),
  forms: () => import('../routes/forms').then((it) => it.FormsView),
  notes: () =>
    import('../routes/own-notes/workspace').then(
      (it) => it.WorkspaceNotes
    ),
  calendar: () =>
    import('../routes/calendar/workspace').then(
      (it) => it.WorkspaceCalendar
    ),
  tasks: () =>
    import('../routes/own-tasks/workspace-page').then(
      (it) => it.WorkspaceTasksPage
    ),
};
