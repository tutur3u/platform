import type { KeyboardEvent, MenuItemConstructorOptions } from 'electron';
import { BAR_APPS, type BarItem } from './app-bar.ts';
import { MENU_KEYS } from '../shared/menu-keys.ts';
import { appMenu } from './lock/lock-menu.ts';
import type { Strings } from './strings.ts';
import type { Desk } from './this-mac/desk.ts';
import type { MessageText } from './this-mac/message-text.ts';
import { zoomBy } from './zoom.ts';

/** A part of Lumen, in an app that shows more of it than Chat. */
type LumenPart = 'settings' | 'graph';

export type MenuActions = {
  open(app: BarItem | 'about'): void;
  /** Does something with the planner, whose screens come to the front. */
  withDesk(run: (desk: Desk) => Promise<void>): void;
  /** The window can show Lumen. Chat can use its engine independently. */
  hasLumen: boolean;
  /** The app's own pages are there, and so Settings. */
  hasPages: boolean;
  /** Nobody has chosen how to start, so nothing leads past the first page. */
  isChoosing: boolean;
  /**
   * Opens a part of Lumen. By its keys only while Lumen is in front, because
   * they may mean something else in another app: false says that it did not.
   * Null: no such entries.
   */
  openInLumen: ((part: LumenPart, byKeys: boolean) => boolean) | null;
  /** Opens the search over all apps, or closes it. Null while it is off. */
  search: ((byKeys: boolean) => void) | null;
  reminds: { get(): boolean; set(on: boolean): void };
  back(): void;
  forward(): void;
  reload(): void;
  /** What the lock adds to the menu of the app. Empty without a lock. */
  updates?: MenuItemConstructorOptions[];
  computer?: MenuItemConstructorOptions[];
  lock: MenuItemConstructorOptions[];
};

/** Everything a page may not do: files, other planners and deleting. */
function fileMenu(
  t: MessageText,
  settings: MenuItemConstructorOptions[],
  { withDesk, reminds, isChoosing }: MenuActions,
  isMac: boolean
): MenuItemConstructorOptions {
  const item = (label: string, run: (desk: Desk) => Promise<void>) => ({
    label: `${label}…`,
    enabled: !isChoosing,
    click: () => withDesk(run),
  });
  return {
    label: t.file,
    submenu: [
      item(t.exportCopy, (desk) => desk.exportCopy()),
      {
        label: t.exportOther,
        enabled: !isChoosing,
        submenu: [
          item(t.exportEvents, (desk) => desk.exportCopy('ics')),
          item(t.exportTasks, (desk) => desk.exportCopy('csv')),
          item(t.exportContacts, (desk) => desk.exportCopy('vcf')),
        ],
      },
      item(t.importCopy, (desk) => desk.importCopy()),
      {
        label: t.remind,
        type: 'checkbox',
        enabled: !isChoosing,
        checked: reminds.get(),
        click: ({ checked }) => reminds.set(checked),
      },
      { type: 'separator' },
      item(t.openAnother, (desk) => desk.openAnother()),
      item(t.goBack, (desk) => desk.goBack()),
      { type: 'separator' },
      item(t.emptyTrash, (desk) => desk.emptyTrash()),
      item(t.deleteAll, (desk) => desk.deleteAll()),
      ...(isMac
        ? []
        : [
            { type: 'separator' as const },
            ...settings,
            { role: 'quit' as const },
          ]),
    ],
  };
}

type Click = MenuItemConstructorOptions['click'];
const byItsKeys = (event?: KeyboardEvent) =>
  event?.triggeredByAccelerator === true;

/** The keys of Settings belong to the app, so here Lumen's have none then. */
function inLumen(
  text: Strings,
  { hasPages, isChoosing }: MenuActions,
  openInLumen: MenuActions['openInLumen']
): MenuItemConstructorOptions[] {
  if (!openInLumen) return [];
  const item = (label: string, part: LumenPart, accelerator?: string) => ({
    label,
    enabled: !isChoosing,
    ...(accelerator && { accelerator }),
    click: ((_item, _window, event) => {
      openInLumen(part, byItsKeys(event));
    }) satisfies Click,
  });
  return [
    item(
      text.lumenSettings,
      'settings',
      hasPages ? undefined : MENU_KEYS.settings
    ),
    item(text.lumenGraph, 'graph', 'CmdOrCtrl+Shift+G'),
  ];
}

export function menuTemplate(
  text: Strings,
  t: MessageText,
  actions: MenuActions,
  isMac = process.platform === 'darwin'
): MenuItemConstructorOptions[] {
  const enabled = !actions.isChoosing;
  const { search } = actions;
  const openInLumen = actions.hasLumen ? actions.openInLumen : null;
  const canShowAbout = enabled && actions.hasPages;
  const about: MenuItemConstructorOptions = {
    label: text.about,
    enabled: canShowAbout,
    ...(canShowAbout && { click: () => actions.open('about') }),
  };
  const settings = actions.hasPages
    ? [
        {
          label: `${text.settings}…`,
          enabled,
          accelerator: MENU_KEYS.settings,
          // In Lumen they open the settings of Lumen, as in Lumen's own app.
          click: ((_item, _window, event) => {
            if (!byItsKeys(event) || !openInLumen?.('settings', true))
              actions.open('settings');
          }) satisfies Click,
        },
      ]
    : [];
  return [
    // Only macOS has a menu for the app itself.
    ...(isMac
      ? [
          appMenu(about, [
            ...settings,
            ...(actions.updates ?? []),
            ...(actions.computer ?? []),
            ...actions.lock,
          ]),
        ]
      : []),
    fileMenu(t, settings, actions, isMac),
    { role: 'editMenu' },
    {
      label: text.view,
      submenu: [
        {
          label: text.reload,
          accelerator: MENU_KEYS.reload,
          click: () => actions.reload(),
        },
        { type: 'separator' },
        // Not the roles of Electron: the top row has to hear of each step.
        {
          label: 'Actual Size',
          accelerator: 'CommandOrControl+0',
          click: () => zoomBy(0),
        },
        {
          label: 'Zoom In',
          accelerator: 'CommandOrControl+Plus',
          click: () => zoomBy(0.5),
        },
        {
          label: 'Zoom Out',
          accelerator: 'CommandOrControl+-',
          click: () => zoomBy(-0.5),
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: text.go,
      submenu: [
        {
          label: text.back,
          enabled,
          accelerator: MENU_KEYS.back,
          click: () => actions.back(),
        },
        {
          label: text.forward,
          enabled,
          accelerator: MENU_KEYS.forward,
          click: () => actions.forward(),
        },
        { type: 'separator' },
        ...(search
          ? [
              {
                label: text.search,
                enabled,
                accelerator: MENU_KEYS.search,
                click: ((_item, _window, event) =>
                  search(byItsKeys(event))) satisfies Click,
              },
            ]
          : []),
        { label: text.mac, enabled, click: () => actions.open('mac') },
        ...(actions.hasLumen
          ? [
              {
                label: text.lumen,
                enabled,
                click: () => actions.open('lumen'),
              },
            ]
          : []),
        ...inLumen(text, actions, openInLumen),
        ...BAR_APPS.map((app, index) => ({
          label: text[app],
          enabled,
          ...(index < 9 && { accelerator: `CmdOrCtrl+${index + 1}` }),
          click: () => actions.open(app),
        })),
      ],
    },
    { role: 'windowMenu' },
  ];
}
