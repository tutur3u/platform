import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  app,
  BaseWindow,
  dialog,
  type MenuItemConstructorOptions,
  powerMonitor,
  webContents,
} from 'electron';
import { CHANNEL } from '../../shared/news/entries.ts';
import type { AppWindow } from '../app-window.ts';
import { BUNDLE_ID } from '../config.ts';
import { appLanguage } from '../language.ts';
import { hasQuestion, isLocked, whileOpen } from '../lock/state.ts';
import { isMeetPage } from '../permissions.ts';
import { eligible } from './approval.ts';
import {
  enrollmentMessage,
  enrollmentReason,
  type UpdateBlock,
} from './enrollment.ts';
import { latest, type Offer, ownerFeed, stillOffered } from './github.ts';
import { cache, receive, received, source } from './receive.ts';
import { enrollDevice, items, save } from './settings.ts';
import { awaitStartup } from './startup.ts';
import { prepare, receipt } from './helper.ts';
import { compatible, ID, NAME, pin, type Pin, PRODUCT } from './policy.ts';
import {
  codeHash,
  directory,
  info,
  preferences,
  read,
  slot,
  stage,
  verify,
} from './stage.ts';

type Host = {
  menu(items: () => MenuItemConstructorOptions[]): void;
  current(): AppWindow | null;
  blocked(): UpdateBlock | false;
  refused(): Promise<string | null>;
};

async function ask(window: AppWindow, build: string) {
  const vi = appLanguage() === 'vi';
  return whileOpen(async (signal) => {
    const result = await dialog.showMessageBox(window.window, {
      type: 'question',
      defaultId: 0,
      cancelId: 0,
      signal,
      message: vi ? 'Cập nhật Tuturuuu (Canary)?' : 'Update Tuturuuu (Canary)?',
      detail: vi
        ? `Ứng dụng sẽ khởi động lại với bản ${build} khi bạn ngừng làm việc.`
        : `The app will restart with build ${build} when you’re idle.`,
      buttons: vi ? ['Để sau', 'Cập nhật'] : ['Later', 'Update'],
    });
    return result.response === 1;
  }, false);
}

// A receipt belongs to one direct launch, one signed build and one slot.
// A lock screen, unresponsive renderer or failed native identity is no proof.
async function acknowledge(
  host: Host,
  root: string,
  live: string,
  trial: string
) {
  const match = /^(stage-[a-f0-9]{40}):([a-f0-9]{48}):([1-9]\d{0,8})$/.exec(
    trial
  );
  if (!match || (await host.refused())) return;
  directory(root);
  const folder = join(root, match[1]!);
  directory(folder);
  const expected = pin(read(join(folder, 'manifest.json')), process.arch);
  if (
    slot(root, expected) !== folder ||
    expected.build !== match[3] ||
    (await info(live)).TuturuuuBuild !== expected.build ||
    (await codeHash(live, process.arch)) !== expected.cdHash
  )
    return;
  const ok = await awaitStartup(async () => {
    const window = host.current();
    if (!window) return false;
    const ready = () =>
      window === host.current() &&
      !window.window.isDestroyed() &&
      !isLocked() &&
      window.desk().ready();
    return ready() && (await window.desk().healthy()) && ready();
  });
  if (ok) receipt(folder, match[2]!, expected.build);
  return ok;
}

export function privateUpdates(plain: boolean, host: Host) {
  if (
    CHANNEL !== 'canary' ||
    String(BUNDLE_ID) !== ID ||
    process.platform !== 'darwin' ||
    !app.isPackaged ||
    !plain ||
    app.commandLine.hasSwitch('user-data-dir')
  )
    return;
  const root = join(app.getPath('userData'), 'Updates');
  const live = join(dirname(process.execPath), '../..');
  if (
    process.execPath !== join(live, 'Contents/MacOS', PRODUCT) ||
    !['/Applications', join(app.getPath('home'), 'Applications')].some(
      (base) => live === join(base, NAME)
    )
  )
    return;

  const trial = process.env.TUTURUUU_UPDATE_TRIAL;
  delete process.env.TUTURUUU_UPDATE_TRIAL;
  let proven = !trial;
  if (trial) {
    void acknowledge(host, root, live, trial).then(
      (ok) => {
        proven = ok === true;
      },
      () => {}
    );
  }

  const feed = ownerFeed();
  if (!feed || process.arch !== 'arm64') return;

  let busy = false;
  let asked: string | undefined;
  let accepted: string | undefined;
  let generation = 0;
  let due = 0;
  let pending: Offer | undefined;
  let error = false;

  let explaining = false;
  const enroll = () => {
    if (explaining) return;
    const window = host.current();
    const reason = enrollmentReason({
      locked: isLocked(),
      question: hasQuestion(),
      window: !!window && !window.window.isDestroyed(),
      busy,
      proven,
      blocked: () => host.blocked(),
    });
    if (reason || !window) {
      // An app-level notice also works when the main window has closed.
      explaining = true;
      const explain = async (signal?: AbortSignal) => {
        await dialog.showMessageBox({
          signal,
          type: 'info',
          message: enrollmentMessage(
            reason || 'window',
            appLanguage() === 'vi'
          ),
        });
      };
      const notice =
        reason === 'locked' ? explain() : whileOpen(explain, undefined);
      void notice
        .catch(() => console.error('Could not show the enrollment notice'))
        .finally(() => {
          explaining = false;
        });
      return;
    }
    busy = true;
    void enrollDevice(
      window.window,
      appLanguage() === 'vi',
      () =>
        window === host.current() &&
        !window.window.isDestroyed() &&
        !host.blocked()
    ).finally(() => {
      busy = false;
    });
  };

  // A suspended or busy Mac may miss ticks. Spread successful checks and
  // retries over a minute without making idle restarts wait for a new poll.
  const deadline = (minutes: number) =>
    Date.now() + minutes * 60000 + Math.floor(Math.random() * 60000);

  const refresh = () =>
    host.menu(() =>
      items(
        root,
        appLanguage() === 'vi',
        error,
        (prefs) => {
          if (isLocked() || hasQuestion()) return;
          generation++;
          pending = undefined;
          asked = accepted = undefined;
          due = 0;
          try {
            save(root, 'switches', prefs);
            error = false;
          } catch {
            error = true;
          }
          refresh();
          tick();
        },
        enroll
      )
    );

  const check = async () => {
    const prefs = preferences(root);
    if (error || !Object.values(prefs).some(Boolean)) return;
    const settings = JSON.stringify(prefs);
    const started = generation;
    const unchanged = () =>
      generation === started && JSON.stringify(preferences(root)) === settings;
    if (pending && pending.record.expires <= Date.now()) pending = undefined;
    if (Date.now() >= due) {
      pending = undefined;
      due = deadline(15);
      try {
        if (await host.refused()) return;
        const current = await verify(live);
        if (!unchanged()) return;
        const offer = await latest(root, feed);
        if (!unchanged()) return;
        save(root, 'checked', Date.now());
        due = deadline(60);
        if (!eligible(offer.record, current.TuturuuuBuild)) return;
        const candidate = offer.record.pin;
        if (
          !unchanged() ||
          existsSync(join(slot(root, candidate), 'attempted'))
        )
          return;
        if (prefs.autoDownload)
          await receive(root, current, offer, unchanged, source(feed));
        if (!unchanged() || offer.record.expires <= Date.now()) return;
        if (!existsSync(slot(root, candidate))) {
          if (!received(root, candidate)) return;
          if (prefs.autoStage)
            await stage(root, current, candidate, cache(root, candidate));
        }
        if (unchanged()) pending = offer;
      } finally {
        refresh();
      }
    }
    if (!pending || (!prefs.autoInstall && !prefs.prompt)) return;
    const offer = pending;
    const { authority, record } = offer;
    const candidate = record.pin;
    const folder = slot(root, candidate);
    const staged = existsSync(folder);
    if (!staged && !prefs.prompt) return;
    if (existsSync(join(folder, 'attempted')) || (await host.refused())) return;
    const window = host.current();
    if (!window) return;
    const clear = () =>
      unchanged() &&
      pending === offer &&
      Date.now() < record.expires &&
      window === host.current() &&
      window.canQuitForUpdate?.() === true &&
      !host.blocked() &&
      !isLocked() &&
      !hasQuestion() &&
      BaseWindow.getAllWindows().every((w) => w === window.window) &&
      webContents
        .getAllWebContents()
        .every(
          (page) =>
            !page.isDestroyed() &&
            !isMeetPage(page.getURL()) &&
            !page.isCurrentlyAudible()
        );
    const key = authority.tip + settings;
    if (!clear()) return;
    if (prefs.prompt && accepted !== key) {
      if (asked === key) return;
      compatible(
        await info(live),
        await verify(
          join(staged ? folder : cache(root, candidate), NAME),
          candidate
        ),
        candidate
      );
      if (!clear()) return;
      asked = key;
      if (!(await ask(window, candidate.build))) return;
      accepted = key;
      await delay(3000);
    }
    const idle = () => clear() && powerMonitor.getSystemIdleTime() >= 60;
    if (!idle() || !window.desk().ready()) return;
    if (!(await window.desk().healthy()) || !idle()) return;
    const installed = await verify(live);
    if (!eligible(record, installed.TuturuuuBuild)) return;
    if (!staged)
      await stage(root, installed, candidate, cache(root, candidate));
    directory(folder);
    const stagedPin: Pin = pin(
      read(join(folder, 'manifest.json')),
      process.arch
    );
    if (JSON.stringify(stagedPin) !== JSON.stringify(candidate)) return;
    const oldHash = await codeHash(live, process.arch);
    compatible(
      installed,
      await verify(join(folder, NAME), candidate),
      candidate
    );
    if (!idle()) return;
    try {
      await stillOffered(authority);
    } catch {
      pending = undefined;
      if (unchanged()) due = deadline(15);
      return;
    }
    if (!idle() || (await host.refused())) return;
    const helper = await prepare(
      live,
      folder,
      candidate,
      oldHash,
      settings,
      authority,
      String(installed.TuturuuuBuild)
    );
    let armed = false;
    try {
      await window.quitForUpdate?.(() => {
        if (!idle() || !helper.ready() || !window.desk().ready()) return false;
        app.once('quit', helper.commit);
        armed = true;
        return true;
      });
    } finally {
      if (!armed) helper.cancel();
    }
  };
  const tick = () => {
    if (!proven || busy) return;
    busy = true;
    const started = generation;
    void check()
      .catch(() => {
        if (started === generation) due = deadline(15);
        pending = undefined;
      })
      .finally(() => {
        busy = false;
      });
  };
  refresh();
  setTimeout(
    () => {
      tick();
      setInterval(tick, 30_000).unref();
      powerMonitor.on('resume', tick);
    },
    trial ? 120_000 : 15_000
  ).unref();
}
