import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog, type BaseWindow } from 'electron';
import { CHANNEL } from '../../shared/news/entries.ts';
import { BUNDLE_ID, DATA_NAME, PRODUCT_NAME } from '../config.ts';
import { habitsTable } from '../habits/table.ts';
import { appLanguage } from '../language.ts';
import { whenOpen, whileOpen } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { isThere } from '../this-mac/disk.ts';
import { type Refusal, run } from '../this-mac/gate.ts';
import type { Keychain } from '../this-mac/keys.ts';
import type { Places } from '../this-mac/places.ts';
import type { StoreOptions } from '../this-mac/store.ts';
import { fileKeychain } from './key-file.ts';
import { DevPlaces, isOwnStorage } from './storage.ts';
import { SyncTrial } from './synced.ts';

/**
 * Tuturuuu (Dev) is built on one Mac and signed by nobody, so the planner's
 * question for our signature can only fail there. The build script of Dev puts
 * this file in the place of `no-dev.ts`. No other app has it in its archive.
 */
const DEV = {
  channel: 'dev',
  product: 'Tuturuuu (Dev)',
  id: 'com.tuturuuu.desktop.dev',
  data: 'Tuturuuu Dev',
} as const;
/**
 * Two more on the same Mac, to try two installed apps with each other. Dev and
 * what somebody keeps in it stay out of that.
 */
const PEER = {
  channel: 'dev',
  product: 'Tuturuuu (Dev Peer)',
  id: 'com.tuturuuu.desktop.dev.peer',
  data: 'Tuturuuu Dev Peer',
} as const;
const PEER_2 = {
  channel: 'dev',
  product: 'Tuturuuu (Dev Peer 2)',
  id: 'com.tuturuuu.desktop.dev.peer2',
  data: 'Tuturuuu Dev Peer 2',
} as const;
const INSTALLS = [DEV, PEER, PEER_2];

export type PlannerRules = {
  /** Null if the planner may open. */
  refused(): Promise<Refusal | null>;
  /** What locks the planner's own key. */
  keychain: Keychain;
  places(root: string): Places;
  habits(
    folder: string,
    account: Parameters<typeof habitsTable>[2],
    homeOn: () => boolean
  ): OwnTable;
  /** Workspaces against the simulated server. Null in every other app. */
  synced(folder: string, names: StoreOptions['names']): SyncTrial | null;
  /** Says once what the data of this app is for, in the new window. */
  introduce(window: BaseWindow): void;
};

type Usual = {
  refused(ask?: typeof run): Promise<Refusal | null>;
  keychain: Keychain;
};

export type Names = {
  channel: string;
  product: string;
  id: string;
  data: string;
  packaged: boolean;
  platform: string;
  /** The folder in use, and the one that holds those of all apps. */
  folder: string;
  appData: string;
};

/** Every name has to be the one of Dev, and what it keeps really its own. */
export const isDev = (names: Names): boolean =>
  INSTALLS.some(
    ({ channel, product, id, data }) =>
      names.channel === channel &&
      names.product === product &&
      names.id === id &&
      names.data === data
  ) &&
  names.packaged === true &&
  names.platform === 'darwin' &&
  names.folder === join(names.appData, names.data) &&
  isOwnStorage(names.folder);

/**
 * The app has to be whole and sealed under the ID of Dev, but anybody may have
 * signed it.
 */
export const askUnsigned: typeof run = (file, args) => {
  const at = args.indexOf('-R');
  if (file !== '/usr/bin/codesign' || at < 0) return run(file, args);
  const own: string = BUNDLE_ID;
  const { id } = INSTALLS.find((one) => one.id === own) ?? DEV;
  return run(file, args.toSpliced(at + 1, 1, `=identifier "${id}"`));
};

const isDevNow = (): boolean =>
  isDev({
    channel: CHANNEL,
    product: PRODUCT_NAME,
    id: BUNDLE_ID,
    data: DATA_NAME,
    packaged: app.isPackaged,
    platform: process.platform,
    folder: app.getPath('userData'),
    appData: app.getPath('appData'),
  });

/**
 * One answer about the app decides for the planner, Habits and the key, and
 * the storage is looked at anew before each step. If anything is not right, all
 * of them stay closed. Nothing here ever turns to the macOS Keychain.
 */
export function plannerRules(usual: Usual): PlannerRules {
  const inFolder = (name: string) => join(app.getPath('userData'), name);
  /** What macOS says about the app. It stays the same while the app runs. */
  let asked: Promise<Refusal | null> | undefined;
  let isWhole = false;
  const refused = async (): Promise<Refusal | null> => {
    if (!isDevNow()) return 'signature';
    const why = await (asked ??= usual.refused(askUnsigned));
    isWhole = why === null;
    return why ?? (isDevNow() ? null : 'signature');
  };
  const check = () => {
    if (!isWhole || !isDevNow())
      throw new Error('This is not the storage of Dev');
  };
  const keyFile = async () => {
    await refused();
    check();
    return fileKeychain(inFolder('dev-planner-key'));
  };
  const keychain: Keychain = {
    encryptStringAsync: async (text) =>
      (await keyFile()).encryptStringAsync(text),
    decryptStringAsync: async (sealed) =>
      (await keyFile()).decryptStringAsync(sealed),
  };
  return {
    refused,
    keychain,
    places: (root) => new DevPlaces(root, check),
    habits(folder, account, homeOn) {
      const table = habitsTable(folder, keychain, account, homeOn);
      return {
        ...table,
        run: async (...given) =>
          (await refused()) === null
            ? table.run(...given)
            : { ok: false, why: 'failed' },
      };
    },
    synced: (folder, names) =>
      new SyncTrial({ root: join(folder, 'Synced'), keychain, names }),
    introduce(window) {
      const noted = inFolder('dev-introduced');
      if (!isDevNow() || isThere(noted)) return;
      void introduce(window)
        .then((read) => {
          if (read) writeFileSync(noted, '', { mode: 0o600 });
        })
        .catch(() => console.warn('[dev] The note could not be kept'));
    },
  };
}

/** Whether the person has read it. If the app locks before that, it returns. */
async function introduce(window: BaseWindow): Promise<boolean> {
  const isVi = appLanguage() === 'vi';
  for (;;) {
    await whenOpen();
    if (window.isDestroyed()) return false;
    const read = await whileOpen(async (signal) => {
      await dialog.showMessageBox(window, {
        type: 'info',
        message: isVi
          ? 'Tuturuuu (Dev) chỉ để dùng thử'
          : 'Tuturuuu (Dev) is for trying things out',
        detail: isVi
          ? 'Dữ liệu ở đây tách riêng khỏi các ứng dụng Tuturuuu khác, được bảo vệ kém hơn và có thể mất khi có bản mới. Đừng lưu nội dung quan trọng ở đây.'
          : 'What you enter here stays apart from your other Tuturuuu apps, is less protected, and can be lost with a new version. Keep nothing important here.',
        buttons: [isVi ? 'Đã hiểu' : 'Got it'],
        signal,
      });
      return true;
    }, false);
    if (read) return !window.isDestroyed();
  }
}
