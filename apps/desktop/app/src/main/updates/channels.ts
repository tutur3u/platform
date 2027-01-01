import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  open as openFile,
  readdir,
  realpath,
  rename,
  rm,
  statfs,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { app, BaseWindow, dialog, net, shell } from 'electron';
import { CHANNEL, type Channel } from '../../shared/news/entries.ts';
import type { ChannelDriver } from '../../shared/updates.ts';
import { appLanguage } from '../language.ts';
import { whenOpen, whileOpen } from '../lock/state.ts';
import { gateFetch } from '../offline/gate.ts';
import type { Leave } from './leave.ts';

type Public = 'stable' | 'nightly';
type Edition = { name: string; id: string; base: string; zip: string };

// The Canary build replaces each literal Nightly name with its own, in tests
// too. Put together here, these keep naming the public Nightly.
const EDITION = 'Nightly';
export const EDITIONS: Record<Public, Edition> = {
  stable: {
    name: 'Tuturuuu',
    id: 'com.tuturuuu.desktop',
    base: 'https://tuturuuu.com/desktop/download/',
    zip: 'Tuturuuu-macos-arm64.zip',
  },
  nightly: {
    name: `Tuturuuu (${EDITION})`,
    id: `com.tuturuuu.desktop.${EDITION.toLowerCase()}`,
    base: 'https://tuturuuu.com/desktop/nightly/',
    zip: `Tuturuuu-${EDITION}-macos-arm64.zip`,
  },
};

const MOST_LIST = 16 * 1024;
const MOST_ZIP = 300 * 1000 * 1000;
const VERSION = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
const SYSTEM = /^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/;

const words = {
  en: {
    title: (name: string) => `Open ${name}?`,
    body: 'It’s a separate app with its own data. If it isn’t on this Mac yet, it will be downloaded first.\n\nYour chats and files stay in this app. Nothing is moved or deleted. Once the other app is open, this one may quit by itself.',
    test: 'Nightly is a test version and may be unstable.',
    yes: 'Open',
    no: 'Cancel',
    failedTitle: (name: string) => `${name} couldn’t be opened`,
    failedBody:
      'Your chats and files are still in this app. Please try again later.',
  },
  vi: {
    title: (name: string) => `Mở ${name}?`,
    body: 'Đây là ứng dụng riêng, có dữ liệu riêng. Nếu máy Mac này chưa có, ứng dụng sẽ được tải về trước.\n\nCác cuộc trò chuyện và tệp của bạn vẫn ở trong ứng dụng này. Không có gì bị di chuyển hay xóa. Khi ứng dụng kia đã mở, ứng dụng này có thể tự thoát.',
    test: 'Nightly là bản thử nghiệm và có thể hoạt động chưa ổn định.',
    yes: 'Mở',
    no: 'Hủy',
    failedTitle: (name: string) => `Không thể mở ${name}`,
    failedBody:
      'Các cuộc trò chuyện và tệp của bạn vẫn ở trong ứng dụng này. Vui lòng thử lại sau.',
  },
};

/** Its text names no path and no person, so it may be logged. */
export class Refused extends Error {}
export function demand(ok: boolean, why: string): asserts ok {
  if (!ok) throw new Refused(why);
}

const execute = promisify(execFile);

/** What the driver needs from this Mac. Tests replace parts of it. */
export type ChannelHost = {
  channel: Channel;
  platform: string;
  arch: string;
  isPackaged: boolean;
  execPath: string;
  /** The version of macOS. */
  system(): string;
  /** Where apps live. */
  folders(): string[];
  temporary(): string;
  fetch(url: string, init: RequestInit): Promise<Response>;
  run(
    file: string,
    args: string[]
  ): Promise<{ stdout: string; stderr: string }>;
  /** Opens an app as Finder does. Empty text means that it worked. */
  launch(path: string): Promise<string>;
};

export const thisMac = (): ChannelHost => ({
  channel: CHANNEL,
  platform: process.platform,
  arch: process.arch,
  isPackaged: app.isPackaged,
  execPath: process.execPath,
  system: () => process.getSystemVersion(),
  folders: () => ['/Applications', join(app.getPath('home'), 'Applications')],
  temporary: () => app.getPath('temp'),
  fetch: (url, init) => gateFetch(net, url, init),
  run: (file, args) =>
    execute(file, args, {
      env: { LC_ALL: 'en_US.UTF-8' },
      timeout: 180_000,
      maxBuffer: 16 * 1024 * 1024,
    }),
  launch: (path) => shell.openPath(path),
});

type Release = { version: string; size: number; sha256: string };

/** The zip that a list offers, or an error. No address is taken from it. */
export function readOffer(
  text: string,
  edition: Edition,
  system: string
): Release {
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Refused('The list can not be read');
  }
  const zip = list?.files?.zip;
  demand(
    list?.app === edition.id &&
      list.name === edition.name &&
      list.processor === 'arm64' &&
      typeof list.version === 'string' &&
      VERSION.test(list.version) &&
      typeof list.macos === 'string' &&
      SYSTEM.test(list.macos) &&
      zip?.name === edition.zip &&
      Number.isSafeInteger(zip.size) &&
      zip.size > 0 &&
      zip.size <= MOST_ZIP &&
      typeof zip.sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(zip.sha256),
    'The list offers no such app'
  );
  demand(isAtLeast(system, list.macos), 'This macOS is too old');
  return { version: list.version, size: zip.size, sha256: zip.sha256 };
}

function isAtLeast(system: string, lowest: string): boolean {
  if (!SYSTEM.test(system)) return false;
  const [has, needs] = [system, lowest].map((text) =>
    text.split('.').map(Number)
  );
  for (let at = 0; at < 3; at += 1) {
    const more = (has?.[at] ?? 0) - (needs?.[at] ?? 0);
    if (more !== 0) return more > 0;
  }
  return true;
}

async function get(
  host: ChannelHost,
  url: string,
  most: number,
  ms: number,
  take: (part: Uint8Array) => Promise<unknown> | void
): Promise<void> {
  const answer = await host.fetch(url, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(ms),
  });
  demand(answer.status === 200 && !!answer.body, 'The website has no answer');
  const reader = answer.body.getReader();
  let count = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      count += value.length;
      demand(count <= most, 'The website sent too much');
      await take(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export const isThere = (path: string) =>
  lstat(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  );

/** Apple's chain, a Developer ID certificate, our team and exactly this app. */
const rule = (id: string) =>
  `=${[
    'anchor apple generic',
    `identifier "${id}"`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
  ].join(' and ')}`;

/** A program for Apple silicon alone: the first eight bytes say so. */
const ARM64 = Buffer.from('cffaedfe0c000001', 'hex');

/** Throws unless this is our signed and notarized app for this Mac. */
export async function verify(
  host: ChannelHost,
  path: string,
  edition: Edition,
  version?: string
): Promise<void> {
  demand((await lstat(path)).isDirectory(), 'This is no app');
  const check = ['--verify', '--deep', '--strict', '-R', rule(edition.id)];
  await host.run('/usr/bin/codesign', [...check, path]);
  const { stderr } = await host.run('/usr/sbin/spctl', [
    ...['--assess', '--type', 'execute', '--verbose=4'],
    path,
  ]);
  demand(
    /^source=Notarized Developer ID$/m.test(stderr),
    'The app is not notarized'
  );
  const { stdout } = await host.run('/usr/bin/plutil', [
    ...['-convert', 'json', '-o', '-'],
    join(path, 'Contents/Info.plist'),
  ]);
  const info = JSON.parse(stdout);
  demand(
    info.CFBundleIdentifier === edition.id &&
      info.CFBundleName === edition.name &&
      info.CFBundleExecutable === edition.name &&
      (version === undefined || info.CFBundleShortVersionString === version),
    'This is another app or version'
  );
  const program = await openFile(join(path, 'Contents/MacOS', edition.name));
  try {
    const { buffer } = await program.read(Buffer.alloc(8), 0, 8, 0);
    demand(buffer.equals(ARM64), 'The app is for another processor');
  } finally {
    await program.close();
  }
}

const MARK = 'com.apple.quarantine';
/**
 * macOS marks what this app writes as a download. An app that nobody has moved
 * in Finder then runs from a read-only copy, where it can not be updated and
 * finds no other version beside it. Call this only for an app that `verify` has
 * just let through.
 */
export async function unmark(host: ChannelHost, path: string): Promise<void> {
  // The first file, folder or link in the app that has the mark.
  const isMarked = async () => {
    const find = [path, '-xattrname', MARK, '-print', '-quit'];
    return (await host.run('/usr/bin/find', find)).stdout !== '';
  };
  if (!(await isMarked())) return;
  await host.run('/usr/bin/xattr', ['-r', '-s', '-d', MARK, path]);
  demand(!(await isMarked()), 'The app is still marked');
}

/** macOS runs this app from a read-only copy, and not from where it lies. */
export const isReadOnlyCopy = ({ execPath }: Pick<ChannelHost, 'execPath'>) =>
  execPath.includes('/AppTranslocation/');

async function offer(host: ChannelHost, edition: Edition): Promise<Release> {
  const parts: Uint8Array[] = [];
  await get(host, `${edition.base}latest.json`, MOST_LIST, 30_000, (part) => {
    parts.push(part);
  });
  const list = Buffer.concat(parts).toString('utf8');
  return readOffer(list, edition, host.system());
}

async function available(host: ChannelHost, to: Public): Promise<boolean> {
  if (to === host.channel) return false;
  const edition = EDITIONS[to];
  try {
    const { version, size } = await offer(host, edition);
    const answer = await host.fetch(
      `${edition.base}${version}/${edition.zip}`,
      {
        method: 'HEAD',
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      }
    );
    return (
      answer.status === 200 &&
      answer.headers.get('content-length') === String(size)
    );
  } catch {
    return false;
  }
}

/** Downloads the newest version and puts it where nothing is yet. */
async function install(
  host: ChannelHost,
  edition: Edition,
  target: string
): Promise<void> {
  const { version, size, sha256 } = await offer(host, edition);

  const temporary = await realpath(host.temporary());
  const { bsize, bavail } = await statfs(temporary);
  demand(bsize * bavail > 5 * size + 2 ** 30, 'There is too little space');
  const folder = await mkdtemp(join(temporary, 'tuturuuu-channel-'));
  try {
    const zip = join(folder, 'app.zip');
    const file = await openFile(zip, 'wx', 0o600);
    const hash = createHash('sha256');
    let count = 0;
    try {
      const address = `${edition.base}${version}/${edition.zip}`;
      await get(host, address, size, 30 * 60_000, async (part) => {
        hash.update(part);
        count += part.length;
        await file.writeFile(part);
      });
    } finally {
      await file.close();
    }
    demand(
      count === size && hash.digest('hex') === sha256,
      'The download is not the file of the list'
    );

    const bundle = `${edition.name}.app`;
    const { stdout } = await host.run('/usr/bin/unzip', ['-Z1', zip]);
    const names = stdout.split('\n').filter(Boolean);
    demand(
      names.length > 0 &&
        names.every(
          (name) =>
            name.startsWith(`${bundle}/`) && !name.split('/').includes('..')
        ),
      'The zip holds something else'
    );
    const ready = join(folder, 'ready');
    await mkdir(ready, { mode: 0o700 });
    await host.run('/usr/bin/ditto', ['-x', '-k', zip, ready]);
    demand((await readdir(ready)).join() === bundle, 'The zip holds more');
    await verify(host, join(ready, bundle), edition, version);
    await unmark(host, join(ready, bundle));

    demand(!(await isThere(target)), 'Something else came there first');
    // The system itself refuses to move a folder over a file or over a folder
    // that holds anything, so an app that appears just now stays as it is.
    await rename(join(ready, bundle), target);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  await verify(host, target, edition, version);
}

/**
 * The folder of this app, if apps belong there. From a read-only copy nobody
 * sees where the app lies, and the way to another version stays open.
 */
function ownFolder(host: ChannelHost): string | null {
  if (!host.isPackaged || host.platform !== 'darwin' || host.arch !== 'arm64')
    return null;
  if (isReadOnlyCopy(host)) return host.folders()[0] ?? null;
  const folder = dirname(join(dirname(host.execPath), '../..'));
  return host.folders().includes(folder) ? folder : null;
}

/**
 * Opens Stable or Nightly beside this app. Each has a bundle ID, a data folder
 * and permissions of its own, and this never reads, copies or changes any of
 * them. An app that is there already is opened if it is ours, and never
 * replaced.
 */
export function createChannelDriver(
  changes: Partial<ChannelHost> = {},
  leave?: Leave
): ChannelDriver {
  const host = { ...thisMac(), ...changes };
  let isBusy = false;
  let ready: Public[] = [];
  let generation = 0;

  const agrees = async (to: Public, window: BaseWindow): Promise<boolean> => {
    const t = words[appLanguage()];
    const box = {
      type: 'question' as const,
      message: t.title(EDITIONS[to].name),
      detail: to === 'nightly' ? `${t.body}\n\n${t.test}` : t.body,
      buttons: [t.no, t.yes],
      defaultId: 0,
      cancelId: 0,
    };
    return whileOpen(
      async (signal) =>
        (await dialog.showMessageBox(window, { ...box, signal })).response ===
        1,
      false
    );
  };

  const tellFailed = async (to: Public, window: BaseWindow): Promise<void> => {
    await whenOpen();
    if (window.isDestroyed()) return;
    const t = words[appLanguage()];
    const box = {
      type: 'error' as const,
      message: t.failedTitle(EDITIONS[to].name),
      detail: t.failedBody,
    };
    await whileOpen(
      (signal) => dialog.showMessageBox(window, { ...box, signal }),
      null
    );
  };

  /** The app to open. Any that is there comes before a download. */
  const find = async (edition: Edition, folder: string): Promise<string> => {
    const bundle = `${edition.name}.app`;
    let refusal: unknown = null;
    for (const place of new Set([folder, ...host.folders()])) {
      const path = join(place, bundle);
      if (!(await isThere(path))) continue;
      try {
        await verify(host, path, edition);
        // Without this it opens as well, but from a read-only copy.
        await unmark(host, path).catch(() =>
          console.warn('[channels] The app keeps its mark')
        );
        await verify(host, path, edition);
        return path;
      } catch (error) {
        refusal ??= error;
      }
    }
    if (refusal) throw refusal;
    const target = join(folder, bundle);
    await install(host, edition, target);
    return target;
  };

  return {
    // No server says yet who may have a private version, so nobody may.
    allowed: () => [],
    ready: () => [...ready],
    async refresh() {
      const check = ++generation;
      const targets: Public[] = ownFolder(host) ? ['stable', 'nightly'] : [];
      const results = await Promise.all(
        targets.map((to) => available(host, to))
      );
      if (check === generation) ready = targets.filter((_, i) => results[i]);
    },
    async open(to) {
      if ((to !== 'stable' && to !== 'nightly') || to === host.channel)
        return false;
      const folder = ownFolder(host);
      const window = BaseWindow.getFocusedWindow();
      if (isBusy || !folder || !window) return false;
      isBusy = true;
      leave?.forget();
      try {
        if (!(await agrees(to, window))) return false;
        const path = await find(EDITIONS[to], folder);
        // First, because an app that runs already answers at once.
        const stay = leave?.expect(to);
        const why = await host.launch(path).catch(() => 'It failed');
        if (why !== '') stay?.();
        demand(why === '', 'macOS did not open the app');
        return true;
      } catch (error) {
        // Errors of the system name folders, and so the person.
        const why = error instanceof Refused ? error.message : 'A step failed';
        console.warn(`[channels] ${why}`);
        void tellFailed(to, window).catch(() => {});
        return false;
      } finally {
        isBusy = false;
      }
    },
  };
}
