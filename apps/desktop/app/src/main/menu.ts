import type { MenuItemConstructorOptions } from 'electron';
import { BAR_APPS, type BarItem } from './app-bar.ts';
import { PRODUCT_NAME } from './config.ts';
import type { Strings } from './strings.ts';
import type { Desk } from './this-mac/desk.ts';
import type { MessageText } from './this-mac/message-text.ts';

export type MenuActions = {
  open(app: BarItem): void;
  /** Does something with the planner, whose screens come to the front. */
  withDesk(run: (desk: Desk) => Promise<void>): void;
  reminds: { get(): boolean; set(on: boolean): void };
  back(): void;
  forward(): void;
  reload(): void;
};

/** Everything a page may not do: files, other planners and deleting. */
function fileMenu(
  t: MessageText,
  { withDesk, reminds }: MenuActions
): MenuItemConstructorOptions {
  const item = (label: string, run: (desk: Desk) => Promise<void>) => ({
    label: `${label}…`,
    click: () => withDesk(run),
  });
  return {
    label: t.file,
    submenu: [
      item(t.exportCopy, (desk) => desk.exportCopy()),
      {
        label: t.exportOther,
        submenu: [
          item(t.exportEvents, (desk) => desk.exportCopy('ics')),
          item(t.exportTasks, (desk) => desk.exportCopy('csv')),
        ],
      },
      item(t.importCopy, (desk) => desk.importCopy()),
      {
        label: t.remind,
        type: 'checkbox',
        checked: reminds.get(),
        click: ({ checked }) => reminds.set(checked),
      },
      { type: 'separator' },
      item(t.openAnother, (desk) => desk.openAnother()),
      item(t.goBack, (desk) => desk.goBack()),
      { type: 'separator' },
      item(t.emptyTrash, (desk) => desk.emptyTrash()),
      item(t.deleteAll, (desk) => desk.deleteAll()),
    ],
  };
}

export function menuTemplate(
  text: Strings,
  t: MessageText,
  actions: MenuActions
): MenuItemConstructorOptions[] {
  return [
    { label: PRODUCT_NAME, role: 'appMenu' },
    fileMenu(t, actions),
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
          accelerator: 'CmdOrCtrl+[',
          click: () => actions.back(),
        },
        {
          label: text.forward,
          accelerator: 'CmdOrCtrl+]',
          click: () => actions.forward(),
        },
        { type: 'separator' },
        { label: t.thisMac, click: () => actions.open('mac') },
        ...BAR_APPS.map((app, index) => ({
          label: text[app],
          ...(index < 9 && { accelerator: `CmdOrCtrl+${index + 1}` }),
          click: () => actions.open(app),
        })),
      ],
    },
    { role: 'windowMenu' },
  ];
}
