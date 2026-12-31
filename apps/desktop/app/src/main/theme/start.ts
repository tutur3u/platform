import { join } from 'node:path';
import { app, type BaseWindow, type NativeImage, nativeImage } from 'electron';
import { fromLumen } from '../../shared/theme/from-lumen.ts';
import { PRODUCT_NAME } from '../config.ts';
import { appLanguage, useLanguage } from '../language.ts';
import { createAppIcon, editionOf } from './app-icon.ts';
import { createLookCalls } from './calls.ts';
import { lookFiles } from './files.ts';
import { LookFile } from './look-file.ts';
import { onLumenChoices, useLook } from './theme.ts';

export type AppLook = {
  signInBanner: { dismissed(): boolean; dismiss(): void };
  /** Answers a page of the app. It throws at anything it should not send. */
  call(name: unknown, value: unknown): Promise<unknown>;
  /** Runs after each change, so that open pages ask again. The answer ends it. */
  onChange(run: () => void): () => void;
};

const MY_LUMEN_LOOK = { en: 'My Lumen look', vi: 'Giao diện Lumen của tôi' };

/** The icon of this installed app, with the corners and edge macOS gives it. */
async function drawnIcon(): Promise<NativeImage | null> {
  // Without packing, this would be the icon of Electron.
  if (!app.isPackaged) return null;
  const bundle = join(app.getPath('exe'), '../../..');
  const size = { width: 512, height: 512 };
  const picture = await nativeImage.createThumbnailFromPath(bundle, size);
  return picture.isEmpty() ? null : picture;
}

/** Once, when the app is ready and before its first window. */
export function startLook(window: () => BaseWindow | null): AppLook {
  const file = new LookFile(
    join(app.getPath('userData'), 'look.json'),
    editionOf(PRODUCT_NAME)
  );
  const icon = createAppIcon<NativeImage>({
    product: PRODUCT_NAME,
    platform: process.platform,
    // Electron takes null as well, but its types do not say so.
    dock: app.dock as
      | { setIcon(icon: string | NativeImage | null): void }
      | undefined,
    drawn: drawnIcon,
  });
  const listeners = new Set<() => void>();
  const show = () => {
    useLook(file.look);
    useLanguage(file.look.language);
    icon?.show(file.look.icon, file.look.badge);
  };
  show();
  const changed = () => {
    show();
    for (const run of listeners) run();
  };
  onLumenChoices((saved) => {
    if (file.look.broughtOver) return;
    const mine = MY_LUMEN_LOOK[appLanguage()];
    if (file.bringOver(fromLumen(saved, mine))) changed();
  });
  return {
    signInBanner: {
      dismissed: () => file.look.signInDismissed === true,
      dismiss: () => file.dismissSignIn(),
    },
    call: createLookCalls({
      file,
      icon,
      files: lookFiles(window),
      languageNow: appLanguage,
      changed,
    }),
    onChange(run) {
      listeners.add(run);
      return () => void listeners.delete(run);
    },
  };
}
