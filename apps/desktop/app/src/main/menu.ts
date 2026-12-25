import type { MenuItemConstructorOptions } from 'electron';
import { BAR_APPS, type BarItem } from './app-bar.ts';
import { channelOf, PRODUCT_NAME } from './config.ts';
import { ENGINE_VERSION } from './lumen/engine-version.ts';
import { inVietnamese } from './menu-text.ts';
import { type Strings, stringsFor } from './strings.ts';
import type { Desk } from './this-mac/desk.ts';
import type { MessageText } from './this-mac/message-text.ts';

export type MenuActions = {
  open(app: BarItem): void;
  /** Does something with the planner, whose screens come to the front. */
  withDesk(run: (desk: Desk) => Promise<void>): void;
  hasLumen: boolean;
  /** Copies the data of the separate Lumen. Null where that isn't possible. */
  fromLumen: (() => void) | null;
  /** Nobody has chosen how to start, so nothing leads past the first page. */
  isChoosing: boolean;
  reminds: { get(): boolean; set(on: boolean): void };
  /** Null until an update is downloaded. */
  restart: (() => void) | null;
  back(): void;
  forward(): void;
  reload(): void;
};

/** What "About" says below the name, the version and the build. */
export const aboutText = (
  text: Strings,
  product: string,
  hasLumen: boolean
): string =>
  [
    `${text.channel}: ${channelOf(product) ?? text.stable}`,
    ...(hasLumen ? [`${text.lumen} ${ENGINE_VERSION}`] : []),
  ].join('\n');

/** The usual items of macOS, and above them what an update asks for. */
const appMenu = (
  text: Strings,
  { restart }: MenuActions
): MenuItemConstructorOptions => ({
  label: PRODUCT_NAME,
  role: 'appMenu',
  ...(restart && {
    submenu: [
      { role: 'about' },
      { label: text.restartToUpdate, click: () => restart() },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  }),
});

/** Everything a page may not do: files, other planners and deleting. */
function fileMenu(
  text: Strings,
  t: MessageText,
  { withDesk, reminds, isChoosing, fromLumen }: MenuActions,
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
        ],
      },
      item(t.importCopy, (desk) => desk.importCopy()),
      ...(fromLumen
        ? [
            {
              label: `${text.fromLumen}…`,
              enabled: !isChoosing,
              click: fromLumen,
            },
          ]
        : []),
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
        : [{ type: 'separator' as const }, { role: 'quit' as const }]),
    ],
  };
}

export function menuTemplate(
  text: Strings,
  t: MessageText,
  actions: MenuActions,
  isMac = process.platform === 'darwin'
): MenuItemConstructorOptions[] {
  const enabled = !actions.isChoosing;
  const menus: MenuItemConstructorOptions[] = [
    // Only macOS has a menu for the app itself.
    ...(isMac ? [appMenu(text, actions)] : []),
    fileMenu(text, t, actions, isMac),
    { role: 'editMenu' },
    {
      label: text.view,
      submenu: [
        {
          label: text.reload,
          accelerator: 'CmdOrCtrl+R',
          click: () => actions.reload(),
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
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
          accelerator: 'CmdOrCtrl+[',
          click: () => actions.back(),
        },
        {
          label: text.forward,
          enabled,
          accelerator: 'CmdOrCtrl+]',
          click: () => actions.forward(),
        },
        { type: 'separator' },
        { label: t.thisMac, enabled, click: () => actions.open('mac') },
        ...(actions.hasLumen
          ? [
              {
                label: text.lumen,
                enabled,
                click: () => actions.open('lumen'),
              },
            ]
          : []),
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
  // Electron names its own items in English only.
  const isVietnamese = text === stringsFor('vi');
  return isMac && isVietnamese ? inVietnamese(menus) : menus;
}
