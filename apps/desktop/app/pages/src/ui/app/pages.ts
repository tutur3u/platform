import type { ComponentType } from 'react';
import type { AppId } from '../../../../src/shared/apps/list';
import { isInBuild } from '../../../../src/shared/apps/only-in-dev.ts';

/**
 * Every app that has a page here. To add one, add its line; nothing else needs a change:
 *
 *   { app: 'tools', page: () => import('../routes/tools').then((it) => it.ToolsView) },
 *
 * Its address is `/tools`, and what stands behind it, such as `/tools/qr`, is for the page itself: see `usePlace`. The
 * bar opens the page for somebody who is not signed in. The build reads this list too, so nothing here may load a page
 * before it is opened. A page that only Tuturuuu (Dev) may have so far also gets a line in `only-in-dev.ts`.
 */
export interface AppPage {
  app: AppId;
  page: () => Promise<ComponentType>;
  /** The list or the menu in the column beside the page. Without it the page has the whole width. */
  column?: () => Promise<ComponentType<ColumnProps>>;
}

export interface ColumnProps {
  /** Only the icons fit. */
  compact: boolean;
  /** Something was opened, so a column over the page closes. */
  onOpened: () => void;
}

const PAGES: readonly AppPage[] = [
  {
    app: 'calendar',
    page: () =>
      import('../routes/calendar/workspace').then((it) => it.PlannerOnly),
  },
  {
    app: 'notes',
    page: () => import('../routes/own-notes').then((it) => it.OwnNotesView),
  },
  {
    app: 'tasks',
    page: () => import('../routes/own-tasks').then((it) => it.OwnTasksView),
  },
  {
    app: 'tools',
    page: () => import('../routes/tools').then((it) => it.ToolsView),
  },
  {
    app: 'chat',
    page: () => import('../routes/chat').then((it) => it.ChatPage),
    column: () => import('../routes/chat').then((it) => it.ChatColumn),
  },
  {
    app: 'contacts',
    page: () => import('../routes/contacts').then((it) => it.ContactsView),
  },
  {
    app: 'docs',
    page: () => import('../routes/docs').then((it) => it.DocsView),
    column: () => import('../routes/docs').then((it) => it.DocsColumn),
  },
  {
    app: 'sheets',
    page: () => import('../routes/sheets').then((it) => it.SheetsView),
    column: () => import('../routes/sheets').then((it) => it.SheetsColumn),
  },
  {
    app: 'slides',
    page: () => import('../routes/slides').then((it) => it.SlidesView),
    column: () => import('../routes/slides').then((it) => it.SlidesColumn),
  },
  {
    app: 'whiteboards',
    page: () =>
      import('../routes/whiteboards').then((it) => it.WhiteboardsView),
    column: () =>
      import('../routes/whiteboards').then((it) => it.WhiteboardsColumn),
  },
  {
    app: 'cms',
    page: () => import('../routes/cms').then((it) => it.CmsView),
  },
  {
    app: 'forms',
    page: () => import('../routes/forms').then((it) => it.FormsView),
    column: () => import('../routes/forms/column').then((it) => it.FormsColumn),
  },
  {
    app: 'worlds',
    page: () => import('../routes/worlds/home').then((it) => it.WorldsHome),
  },
  {
    app: 'habits',
    page: () => import('../routes/habits').then((it) => it.HabitsPage),
  },
  {
    app: 'vision',
    page: () => import('../routes/vision').then((it) => it.VisionView),
    column: () => import('../routes/vision').then((it) => it.VisionColumn),
  },
  {
    app: 'track',
    page: () => import('../routes/track').then((it) => it.TimeTracker),
  },
  {
    app: 'lms',
    page: () => import('../routes/lms').then((it) => it.LmsView),
  },
  {
    app: 'storefront',
    page: () => import('../routes/storefront').then((it) => it.StorefrontView),
  },
];

/** The pages of this version. */
export const APP_PAGES = PAGES.filter(({ app }) => isInBuild(app));
