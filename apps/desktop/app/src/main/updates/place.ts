import { mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { app, type BaseWindow, dialog, type MessageBoxOptions } from 'electron';
import { appLanguage } from '../language.ts';
import { whenOpen, whileOpen } from '../lock/state.ts';
import { startAgain } from './again.ts';
import {
  type ChannelHost,
  demand,
  EDITIONS,
  isReadOnlyCopy,
  isThere,
  Refused,
  thisMac,
  unmark,
  verify,
} from './channels.ts';

const words = {
  en: {
    title: (name: string) => `Put ${name} in Applications?`,
    body: 'macOS opened it from a temporary copy, so it can’t update itself. The app restarts once. Your chats and files stay where they are.',
    yes: 'Put There and Restart',
    no: 'Later',
    failedTitle: (name: string) => `${name} couldn’t be put in Applications`,
    failedBody:
      'Quit the app and drag it to Applications in Finder. If another version is there, Finder asks whether to replace it. Your chats and files stay.',
    goneTitle: (name: string) => `${name} didn’t open again`,
    goneBody:
      'It’s in your Applications folder. Open it from there. Your chats and files are still there.',
  },
  vi: {
    title: (name: string) => `Đưa ${name} vào thư mục Ứng dụng?`,
    body: 'macOS đã mở ứng dụng từ một bản sao tạm, nên ứng dụng không thể tự cập nhật. Ứng dụng sẽ khởi động lại một lần. Các cuộc trò chuyện và tệp của bạn vẫn ở nguyên chỗ cũ.',
    yes: 'Đưa vào và khởi động lại',
    no: 'Để sau',
    failedTitle: (name: string) => `Không thể đưa ${name} vào thư mục Ứng dụng`,
    failedBody:
      'Hãy thoát ứng dụng rồi kéo vào thư mục Ứng dụng trong Finder. Nếu ở đó đã có phiên bản khác, Finder sẽ hỏi bạn có muốn thay thế không. Các cuộc trò chuyện và tệp của bạn vẫn còn.',
    goneTitle: (name: string) => `${name} chưa mở lại được`,
    goneBody:
      'Ứng dụng đã nằm trong thư mục Ứng dụng. Hãy mở ứng dụng từ đó. Các cuộc trò chuyện và tệp của bạn vẫn còn.',
  },
};

/** Stable and Nightly. The private versions are put in place by their own updater. */
const editionOf = ({ channel }: ChannelHost) =>
  channel === 'stable' || channel === 'nightly' ? EDITIONS[channel] : null;

/**
 * Where this very version lies among the apps, without the mark that made macOS
 * copy it. If no app of this name is there, this one is put there. Another
 * version is never replaced.
 */
export async function putInPlace(
  host: ChannelHost,
  version: string
): Promise<string> {
  const edition = editionOf(host);
  demand(edition !== null, 'This version has no public place');
  const bundle = `${edition.name}.app`;
  for (const folder of host.folders()) {
    const path = join(folder, bundle);
    if (!(await isThere(path))) continue;
    await verify(host, path, edition, version);
    await unmark(host, path);
    await verify(host, path, edition, version);
    return path;
  }
  const [folder] = host.folders();
  demand(folder !== undefined, 'There is no folder for apps');
  const target = join(folder, bundle);
  // On the same disk, so the finished app comes there in one step.
  const temporary = await mkdtemp(join(folder, '.tuturuuu-'));
  try {
    const copy = join(temporary, bundle);
    const own = join(dirname(host.execPath), '../..');
    await host.run('/usr/bin/ditto', [own, copy]);
    await verify(host, copy, edition, version);
    await unmark(host, copy);
    demand(!(await isThere(target)), 'Something else came there first');
    await rename(copy, target);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  await verify(host, target, edition, version);
  return target;
}

/** Asks once per start, and starts the app anew from its place after a yes. */
export async function offerPlace(
  window: () => BaseWindow | undefined,
  changes: Partial<ChannelHost> = {}
): Promise<void> {
  const host = { ...thisMac(), ...changes };
  const edition = editionOf(host);
  if (host.platform !== 'darwin' || host.arch !== 'arm64' || !edition) return;
  if (!host.isPackaged || !isReadOnlyCopy(host)) return;
  const show = async (box: MessageBoxOptions): Promise<number> => {
    await whenOpen();
    const parent = window();
    if (!parent || parent.isDestroyed()) return 0;
    return whileOpen(
      async (signal) =>
        (await dialog.showMessageBox(parent, { ...box, signal })).response,
      0
    );
  };
  const t = words[appLanguage()];
  const isAgreed = await show({
    type: 'question',
    message: t.title(edition.name),
    detail: t.body,
    buttons: [t.no, t.yes],
    defaultId: 1,
    cancelId: 0,
  });
  if (isAgreed !== 1) return;
  try {
    const path = await putInPlace(host, app.getVersion());
    // As macOS names it once it runs.
    const program = join(await realpath(path), 'Contents/MacOS', edition.name);
    const failed = { title: t.goneTitle(edition.name), body: t.goneBody };
    app.relaunch(startAgain({ path, program }, failed));
    app.quit();
  } catch (error) {
    // Errors of the system name folders, and so the person.
    const why = error instanceof Refused ? error.message : 'A step failed';
    console.warn(`[place] ${why}`);
    await show({
      type: 'error',
      message: t.failedTitle(edition.name),
      detail: t.failedBody,
    });
  }
}
