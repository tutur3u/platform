import type { AppId } from '../apps/list.ts';

/**
 * Apps whose pages here give their list to the sidebar of the window. The
 * others show their own beside the page. Nobody may see both.
 */
const MOVED: readonly string[] = [
  'tasks',
  'calendar',
  'notes',
  'chat',
  'forms',
  'sheets',
  'slides',
  'whiteboards',
  'docs',
  'contacts',
  'cms',
  'tools',
  'vision',
] satisfies AppId[];

export const hasMoved = (app: string): app is AppId => MOVED.includes(app);
