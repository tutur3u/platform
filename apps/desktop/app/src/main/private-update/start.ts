import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { app, dialog } from 'electron';
import { CHANNEL } from '../../shared/news/entries.ts';
import type { AppWindow } from '../app-window.ts';
import { BUNDLE_ID } from '../config.ts';
import { appLanguage } from '../language.ts';
import { hasQuestion, isLocked, whileOpen } from '../lock/state.ts';
import { awaitStartup } from './startup.ts';
import { prepare, receipt } from './helper.ts';
import { compatible, ID, NAME, pin, type Pin, PRODUCT } from './policy.ts';
import {
  codeHash,
  directory,
  info,
  offer,
  preferences,
  read,
  slot,
  stage,
  verify,
} from './stage.ts';

type Host = {
  current(): AppWindow | null;
  blocked(): boolean;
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

  let busy = false;
  let asked: string | undefined;
  let accepted: string | undefined;
  const check = async () => {
    const prefs = preferences(root);
    if (!prefs.prompt && !prefs.autoStage && !prefs.autoInstall) return;
    const settings = JSON.stringify(prefs);
    const unchanged = () => JSON.stringify(preferences(root)) === settings;
    const current = await info(live);
    const candidate = offer(root, current);
    if (!candidate) return;
    const folder = slot(root, candidate);
    if (existsSync(join(folder, 'attempted'))) return;
    let staged = existsSync(folder);
    if (!prefs.prompt && !(staged ? prefs.autoInstall : prefs.autoStage))
      return;
    if (await host.refused()) return;
    const window = host.current();
    const clear = () =>
      window &&
      window === host.current() &&
      !window.window.isDestroyed() &&
      !host.blocked() &&
      !isLocked() &&
      !hasQuestion() &&
      unchanged();
    const key = JSON.stringify(candidate) + settings;
    if (!staged && prefs.autoStage && unchanged()) {
      await stage(root, current, candidate);
      staged = true;
    }
    const automatic = prefs.autoInstall && staged && !prefs.prompt;
    if (!automatic && accepted !== key) {
      if (!prefs.prompt || !window || !clear() || asked === key) return;
      compatible(
        current,
        await verify(
          join(staged ? folder : join(root, 'incoming'), NAME),
          candidate
        ),
        candidate
      );
      if (!clear()) return;
      asked = key;
      if (!(await ask(window, candidate.build))) return;
      accepted = key;
      await delay(3_000);
    }
    if (!window || !clear() || !window.desk().ready()) return;
    if (!(await window.desk().healthy()) || !clear()) return;
    if (!staged) await stage(root, current, candidate);
    directory(folder);
    const stagedPin: Pin = pin(
      read(join(folder, 'manifest.json')),
      process.arch
    );
    if (JSON.stringify(stagedPin) !== JSON.stringify(candidate)) return;
    const oldHash = await codeHash(live, process.arch);
    const installed = await verify(live);
    compatible(
      installed,
      await verify(join(folder, NAME), candidate),
      candidate
    );
    if (!clear()) return;
    const helper = await prepare(live, folder, candidate, oldHash, settings);
    let armed = false;
    try {
      await window.quitForUpdate?.(() => {
        if (!clear() || !helper.ready() || !window.desk().ready()) return false;
        if (
          JSON.stringify(offer(root, installed)) !== JSON.stringify(candidate)
        )
          return false;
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
    void check()
      .catch(() => {})
      .finally(() => {
        busy = false;
      });
  };
  setTimeout(
    () => {
      tick();
      setInterval(tick, 60_000).unref();
    },
    trial ? 120_000 : 15_000
  ).unref();
}
