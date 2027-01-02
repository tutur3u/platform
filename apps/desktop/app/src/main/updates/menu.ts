import type { MenuItemConstructorOptions } from 'electron';
import type { UpdateNews } from '../../shared/updates.ts';
import {
  ENROLLMENTS,
  stateKey,
  UPDATE_FAULTS,
  UPDATE_WHENS,
  updatesEn,
  updatesVi,
} from '../../shared/updates-text.ts';
import { shownVersion } from '../../shared/version.ts';
import type { UpdateControl } from './control.ts';

const timeIn = (vi: boolean, at: number) =>
  new Intl.DateTimeFormat(vi ? 'vi-VN' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(at);

function checked(at: number | null, vi: boolean): string {
  const text = vi ? updatesVi : updatesEn;
  if (at === null) return text['appUpdates.neverChecked'];
  return text['appUpdates.checkedAt'].replace('{when}', timeIn(vi, at));
}

/** In Settings the row says what this is about. Here the line has to. */
function enrollmentLine(
  is: NonNullable<UpdateNews['enrollment']>,
  vi: boolean
): string {
  const text = vi ? updatesVi : updatesEn;
  const state = text[ENROLLMENTS[is]];
  return is === 'unknown'
    ? `${text['appUpdates.enrollment']}: ${state}`
    : state;
}

/** The same state, choices and words as in Settings, without a page. */
export function updateItems(
  control: UpdateControl,
  news: UpdateNews,
  vi: boolean,
  show: {
    openSettings(): void;
    /** Null: there is no news to show. */
    showNotice: (() => void) | null;
  }
): MenuItemConstructorOptions[] {
  const text = vi ? updatesVi : updatesEn;
  const line = (label: string) => ({ enabled: false, label });
  const { enroll } = control;
  const { available, canRetry } = news;
  const { showNotice } = show;
  const submenu: MenuItemConstructorOptions[] = [
    line(text[stateKey(news)]),
    ...(news.why ? [line(text[UPDATE_FAULTS[news.why]])] : []),
    ...(news.current
      ? [
          line(
            text['appUpdates.current'].replace(
              '{version}',
              shownVersion({ version: news.current })
            )
          ),
        ]
      : []),
    ...(news.available
      ? [
          line(
            text['appUpdates.next'].replace(
              '{version}',
              shownVersion({ version: news.available })
            )
          ),
        ]
      : []),
    ...(news.is === 'unoffered' && news.offerEndedAt
      ? [
          line(
            text['appUpdates.offerEnded'].replace(
              '{when}',
              timeIn(vi, news.offerEndedAt)
            )
          ),
        ]
      : []),
    line(checked(news.checkedAt, vi)),
    { type: 'separator' },
    {
      type: 'checkbox',
      label: text['appUpdates.auto'],
      checked: news.auto,
      // macOS has already moved the mark, so the menu is drawn again after it.
      click: ({ checked: on }) => void control.auto(on),
    },
    ...news.modes.map((mode): MenuItemConstructorOptions => ({
      // As radio items, macOS would mark one of them even if none was chosen.
      type: 'checkbox',
      label: text[UPDATE_WHENS[mode]],
      enabled: news.auto,
      checked: news.auto && news.when === mode,
      click: () => void control.when(mode),
    })),
    { type: 'separator' },
    ...(canRetry
      ? [
          {
            label: text['appUpdates.retry'],
            click: () => void control.retry(),
          },
        ]
      : []),
    ...(available && control.read().canAccept
      ? [
          {
            label: text['appUpdates.accept'],
            click: () => void control.accept(available),
          },
        ]
      : []),
    {
      label: text['appUpdates.install'],
      enabled: news.is === 'ready',
      click: () =>
        void control
          .install()
          .catch(() => console.warn('[updates] It could not be installed')),
    },
  ];
  // The way to the notice for the keyboard, and back to it after "Later".
  if (showNotice)
    submenu.push({
      label: text['appUpdates.showNotice'],
      click: () => showNotice(),
    });
  if (news.enrollment)
    submenu.push(
      { type: 'separator' },
      line(enrollmentLine(news.enrollment, vi))
    );
  if (enroll)
    submenu.push({ label: text['appUpdates.enroll'], click: () => enroll() });
  return [
    {
      label: text['appUpdates.check'],
      // The answer shows in Settings. A check on its way is joined there.
      click() {
        control.check();
        show.openSettings();
      },
    },
    { label: text['appUpdates.title'], submenu },
  ];
}
