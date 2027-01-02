import { appAddress } from '../apps/address.ts';
import { APP_ORIGIN } from '../config.ts';
import { wordOf } from '../libraries/list.ts';
import type { Target } from './home.ts';

/** The day in this Mac's time, as Calendar writes it. */
const dayOf = (iso: string) => {
  const at = new Date(iso);
  const two = (part: number) => String(part).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};

/**
 * Where a click on Home leads, always on our website. The ids in it were
 * checked when the account's answer was read. Null for an app without a page.
 */
export function homeAddress(target: Target): string | null {
  switch (target.what) {
    case 'event': {
      const { event, library } = target;
      const start = new Date(event.start).getTime();
      // One that began before today stands under today.
      const day = dayOf(new Date(Math.max(start, today())).toISOString());
      const asked = new URLSearchParams({ eventId: event.id, date: day });
      return `${APP_ORIGIN}/calendar/${wordOf(library)}?${asked}`;
    }
    case 'task': {
      const { id, board, workspace } = target.task;
      const place = `${workspace.id}/boards/${board.id}`;
      return `${APP_ORIGIN}/tasks/${place}?task=${id}`;
    }
    // The website can't open one of them by its address, only its own Home.
    case 'chat':
      return null;
    case 'unread':
      return isCounted(target.app) ? appAddress(target.app, null) : null;
    case 'see':
      // Mira is a page of the app. The website's address for it is its Home.
      return target.see === 'mira'
        ? null
        : appAddress(target.see, wordOf(target.library));
  }
}

/** The apps whose unread things are counted. */
const COUNTED = ['tasks', 'mail', 'chat', 'track'] as const;
const isCounted = (app: string): app is (typeof COUNTED)[number] =>
  COUNTED.some((one) => one === app);
const today = () => new Date().setHours(0, 0, 0, 0);
