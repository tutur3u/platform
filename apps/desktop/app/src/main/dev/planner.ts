import { StorageRefused } from '../this-mac/guarded-store.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog, type BaseWindow } from 'electron';
import { reportPlanner } from './launch-check.ts';
import { buildsHere, CHANNEL } from '../../shared/news/entries.ts';
import { RECORDS } from '../app-records/tables.ts';
import { BUNDLE_ID, DATA_NAME, PRODUCT_NAME } from '../config.ts';
import { habitsTable } from '../habits/table.ts';
import { appLanguage } from '../language.ts';
import { whenOpen, whileOpen } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Layout } from '../this-mac/database.ts';
import { isThere } from '../this-mac/disk.ts';
import { type Refusal, run } from '../this-mac/gate.ts';
import type { Keychain } from '../this-mac/keys.ts';
import type { Places } from '../this-mac/places.ts';
import { fileKeychain } from './key-file.ts';
import { DevPlaces, isOwnRecords, isOwnStorage } from './storage.ts';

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

export type PlannerRules = {
  reportStart?(ready: boolean): void;
  /** Null if the planner may open. */
  refused(): Promise<Refusal | null>;
  /** What locks the keys of the planner and of the vision boards. */
  keychain: Keychain;
  places(root: string, layout?: Layout): Places;
  habits(
    folder: string,
    account: Parameters<typeof habitsTable>[2],
    homeOn: () => boolean,
    homeLayout: Parameters<typeof habitsTable>[4],
    openWindow?: Parameters<typeof habitsTable>[5],
    watch?: Parameters<typeof habitsTable>[6]
  ): OwnTable;
  /** Asks these rules before each call, also when the file is open already. */
  guard(table: OwnTable): OwnTable;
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
  names.channel === DEV.channel &&
  names.product === DEV.product &&
  names.id === DEV.id &&
  names.data === DEV.data &&
  names.packaged === true &&
  names.platform === 'darwin' &&
  names.folder === join(names.appData, DEV.data) &&
  isOwnStorage(names.folder);

/**
 * The app has to be whole and sealed under the ID of Dev, but anybody may have
 * signed it.
 */
export const askUnsigned: typeof run = (file, args) => {
  const at = args.indexOf('-R');
  if (file !== '/usr/bin/codesign' || at < 0) return run(file, args);
  return run(file, args.toSpliced(at + 1, 1, `=identifier "${DEV.id}"`));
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
 * One answer about the app decides for the planner, Habits, the vision boards
 * and the key, and the storage is looked at anew before each step. If anything
 * is not right, all of them stay closed. Nothing here ever turns to the macOS
 * Keychain.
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
      throw new StorageRefused('This is not the storage of Dev');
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
  const guard = (table: OwnTable): OwnTable => ({
    ...table,
    run: async (...given) =>
      (await refused()) === null
        ? table.run(...given)
        : { ok: false, why: 'failed' },
  });
  return {
    reportStart(ready) {
      const folder = process.env.TUTURUUU_DEV_CHECK;
      delete process.env.TUTURUUU_DEV_CHECK;
      if (folder && isDevNow())
        reportPlanner(folder, buildsHere()[0]?.number ?? null, ready);
    },
    refused,
    keychain,
    places(root, layout) {
      const checkRecords = () => {
        check();
        if (!isOwnRecords(root))
          throw new StorageRefused('These are not the records of Dev');
      };
      const rule = layout === RECORDS ? checkRecords : check;
      return new DevPlaces(root, rule, layout);
    },
    habits: (folder, ...rest) => guard(habitsTable(folder, keychain, ...rest)),
    guard,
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
