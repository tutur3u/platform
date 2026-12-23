import type { MenuItemConstructorOptions } from 'electron';
import { PRODUCT_NAME, QUICK_LINKS } from './config.ts';
import type { Strings } from './strings.ts';

export type MenuActions = {
  open(url: string): void;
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
        ...QUICK_LINKS.map(({ id, url, accelerator }) => ({
          label: text[id],
          accelerator,
          click: () => actions.open(url),
        })),
      ],
    },
    { role: 'windowMenu' },
  ];
}
