import type { MenuItemConstructorOptions } from 'electron';
import { BAR_APPS, type BarApp } from './app-bar.ts';
import { PRODUCT_NAME } from './config.ts';
import type { Strings } from './strings.ts';

export type MenuActions = {
  open(app: BarApp): void;
  back(): void;
  forward(): void;
  reload(): void;
};

export function menuTemplate(
  text: Strings,
  actions: MenuActions
): MenuItemConstructorOptions[] {
  return [
    { label: PRODUCT_NAME, role: 'appMenu' },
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
