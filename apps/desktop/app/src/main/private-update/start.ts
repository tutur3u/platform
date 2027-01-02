import { activity } from '../update-activity.ts';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  app,
  BaseWindow,
  dialog,
  type MenuItemConstructorOptions,
  net,
  powerMonitor,
  webContents,
} from 'electron';
import { CHANNEL } from '../../shared/news/entries.ts';
import type {
  UpdateDriver,
  UpdateFault,
  UpdateNews,
  UpdateProgress,
} from '../../shared/updates.ts';
import { choice, selected } from './choices.ts';
import type { AppWindow } from '../app-window.ts';
import { BUNDLE_ID } from '../config.ts';
import { appLanguage } from '../language.ts';
import { hasQuestion, isLocked, whileOpen } from '../lock/state.ts';
import { mayBegin } from '../offline/under-way.ts';
import { isMeetPage } from '../permissions.ts';
import { CheckFault, eligible, OfferExpired } from './approval.ts';
import {
  enrollmentMessage,
  enrollmentReason,
  type UpdateBlock,
} from './enrollment.ts';
import { latest, type Offer, ownerFeed, stillOffered } from './github.ts';
import { cache, receive, received, source } from './receive.ts';
import {
  checkStatus,
  enrollDevice,
  explainEnrollment,
  items,
  save,
} from './settings.ts';
import { stays } from '../updates/stays.ts';
import { acknowledge } from './acknowledge.ts';
import { prepare, STAYED } from './helper.ts';
import {
  discardLeft,
  goBack,
  isPutOff,
  isUnderWay,
  pendingSwap,
} from './recover.ts';
import { whySpent } from './spent.ts';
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
  /** Whether this build stays, which a first start has yet to show. */
  keptWhen?(is: () => boolean): void;
  attach?(driver: UpdateDriver): () => void;
  menu(items: () => MenuItemConstructorOptions[]): void;
  current(): AppWindow | null;
  blocked(): UpdateBlock | false;
  refused(): Promise<string | null>;
};

async function ask(window: AppWindow, build: string, now = false) {
  const vi = appLanguage() === 'vi';
  return whileOpen(async (signal) => {
    const result = await dialog.showMessageBox(window.window, {
      type: 'question',
      defaultId: 0,
      cancelId: 0,
      signal,
      message: vi ? 'Cập nhật Tuturuuu (Canary)?' : 'Update Tuturuuu (Canary)?',
      detail: now
        ? vi
          ? `Khởi động lại để cài đặt bản ${build}?`
          : `Restart to install build ${build}?`
        : vi
          ? `Ứng dụng sẽ khởi động lại với bản ${build} khi bạn ngừng làm việc.`
          : `The app will restart with build ${build} when you’re idle.`,
      buttons: vi ? ['Để sau', 'Cập nhật'] : ['Later', 'Update'],
    });
    return !signal.aborted && result.response === 1;
  }, false);
}

/** Null: this is not the installed Canary, so nothing here may exchange it. */
function installed(plain: boolean) {
  if (
    CHANNEL !== 'canary' ||
    String(BUNDLE_ID) !== ID ||
    process.platform !== 'darwin' ||
    !app.isPackaged ||
    !plain ||
    app.commandLine.hasSwitch('user-data-dir')
  )
    return null;
  const root = join(app.getPath('userData'), 'Updates');
  const live = join(dirname(process.execPath), '../..');
  if (
    process.execPath !== join(live, 'Contents/MacOS', PRODUCT) ||
    !['/Applications', join(app.getPath('home'), 'Applications')].some(
      (base) => live === join(base, NAME)
    )
  )
    return null;
  return { root, live };
}

/** So long a quit may wait until the update is checked once more. */
const QUIT_LIMIT_MS = 20_000;
/** An ordinary quit has closed the window by then. */
const ASKED_MS = 1_500;

/** The last build could not come back, so this one only updates nothing. */
let hasStayed = false;

/**
 * Before anything opens: this build was put in place, and nobody confirmed it
 * before the helper ended. True: the app must quit now. The way back is ready, and
 * brings the last build once this one has quit. Or a helper still works on the
 * exchange, and opens the app itself.
 */
export async function returnsToLastBuild(plain: boolean): Promise<boolean> {
  const place = installed(plain);
  hasStayed = process.env[STAYED] !== undefined;
  delete process.env[STAYED];
  if (!place || process.env.TUTURUUU_UPDATE_TRIAL) return false;
  if (isUnderWay(place.root)) return true;
  // Neither line names a path or what went wrong. Until a start finds this in
  // order, the build that is here updates nothing.
  try {
    const swap = pendingSwap(place.root, place.live);
    if (!swap) return false;
    if (!hasStayed) {
      const last = await goBack(place.live, swap);
      if (last.ready()) {
        app.once('quit', last.commit);
        console.info('[updates] Not confirmed: goes back');
        return true;
      }
    }
    console.info('[updates] Not confirmed: stays');
  } catch {
    console.warn('[updates] The last build can’t come back now');
  }
  hasStayed = true;
  return false;
}

function whyFailed(error: unknown): UpdateFault {
  const why = error instanceof CheckFault ? error.why : 'unknown';
  return why === 'server' && !net.isOnline() ? 'offline' : why;
}

export function privateUpdates(plain: boolean, host: Host) {
  const place = installed(plain);
  if (!place) return;
  const { root, live } = place;

  const trial = process.env.TUTURUUU_UPDATE_TRIAL;
  delete process.env.TUTURUUU_UPDATE_TRIAL;
  let proven = !trial && !hasStayed;
  host.keptWhen?.(() => proven);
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
  let notify: (() => void) | undefined;
  let step: NonNullable<UpdateNews['failed']> = 'check';
  let status: UpdateNews['is'] = 'idle';
  let progress: UpdateNews['progress'] = null;
  let why: UpdateFault = 'unknown';
  /** The version that was found was tried here, and is not tried again. */
  let isSpent = false;
  let offerEndedAt: number | undefined;
  let currentBuild: string | null = null;
  let pendingSettings = '';
  let enrolled = false;
  let committing = false;
  const show = (now: UpdateProgress) => {
    progress = now;
    if (now.done === now.total && status === 'loading') status = 'preparing';
    notify?.();
  };
  const ready = () =>
    pending &&
    pending.record.expires > Date.now() &&
    JSON.stringify(preferences(root)) === pendingSettings &&
    status === 'ready';

  const endOf = () =>
    pending && pending.record.expires <= Date.now()
      ? pending.record.expires
      : undefined;
  /** The offer ended while it was here, so nothing of it may be installed. */
  const lapse = () => {
    const end = endOf();
    if (end === undefined) return false;
    pending = undefined;
    status = 'unoffered';
    offerEndedAt = end;
    return true;
  };

  let feedback: 'locked' | 'question' | 'window' | undefined;
  const enroll = () => {
    const window = host.current();
    const reason = enrollmentReason({
      locked: isLocked(),
      question: hasQuestion(),
      window: !!window && !window.window.isDestroyed(),
      busy,
      proven,
      blocked: () => host.blocked(),
    });
    if (
      !window ||
      reason === 'locked' ||
      reason === 'question' ||
      reason === 'window'
    ) {
      feedback =
        reason === 'locked' || reason === 'question' ? reason : 'window';
      refresh();
      return;
    }
    if (feedback) {
      feedback = undefined;
      refresh();
    }
    if (reason) {
      void explainEnrollment(
        window.window,
        reason,
        appLanguage() === 'vi'
      ).catch(() => console.error('Could not show the enrollment notice'));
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
    notify
      ? notify()
      : host.menu(() =>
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
            enroll,
            feedback && enrollmentMessage(feedback, appLanguage() === 'vi')
          )
        );

  type Intent = 'accept' | 'tick' | 'check' | 'install' | 'quit';
  const check = async (intent: Intent): Promise<boolean | undefined> => {
    if (!mayBegin()) return;
    const manual = intent === 'install' || intent === 'quit';
    const prefs = preferences(root);
    if (error || (intent === 'tick' && !Object.values(prefs).some(Boolean)))
      return;
    if (manual && (!ready() || (intent === 'quit' && !prefs.onQuit))) return;
    const settings = JSON.stringify(prefs);
    const started = generation;
    const unchanged = () =>
      generation === started && JSON.stringify(preferences(root)) === settings;
    lapse();
    const consent = intent === 'accept' ? pending : undefined;
    if (
      intent === 'accept' &&
      (!consent || status !== 'available' || settings !== pendingSettings)
    )
      return;
    if (!manual && (consent || intent === 'check' || Date.now() >= due)) {
      step = 'check';
      status = 'checking';
      isSpent = false;
      pending = undefined;
      due = deadline(15);
      notify?.();
      try {
        if (await host.refused()) throw new CheckFault('blocked');
        const current = await verify(live);
        if (!unchanged()) return;
        currentBuild = String(current.TuturuuuBuild);
        const offer = await latest(root, feed);
        if (!unchanged()) return;
        save(root, 'checked', Date.now());
        status = 'none';
        due = deadline(60);
        if (!eligible(offer.record, current.TuturuuuBuild)) return;
        const candidate = offer.record.pin;
        if (!unchanged()) return;
        if (existsSync(join(slot(root, candidate), 'attempted'))) {
          // There is a newer one, and it will not be tried again here.
          step = 'install';
          status = 'failed';
          why = whySpent(slot(root, candidate));
          isSpent = true;
          return;
        }
        const agreed =
          consent &&
          consent.authority.tip === offer.authority.tip &&
          JSON.stringify(consent.record.pin) === JSON.stringify(candidate);
        if (
          !agreed &&
          (consent ||
            (prefs.prompt && host.attach) ||
            !Object.values(prefs).some(Boolean))
        ) {
          status = 'available';
          pending = offer;
          pendingSettings = settings;
          return;
        }
        pending = offer;
        pendingSettings = settings;
        if (prefs.autoDownload || agreed) {
          step = 'download';
          status = 'loading';
          progress = null;
          notify?.();
          await receive(root, current, offer, unchanged, source(feed), show);
          enrolled = true;
        }
        if (!unchanged() || offer.record.expires <= Date.now()) return;
        if (!existsSync(slot(root, candidate))) {
          if (!received(root, candidate)) {
            status = 'available';
            return;
          }
          if (prefs.autoStage || agreed) {
            step = 'prepare';
            status = 'preparing';
            notify?.();
            await stage(root, current, candidate, cache(root, candidate));
          }
        }
        if (unchanged() && offer.record.expires > Date.now()) {
          pendingSettings = settings;
          pending = offer;
          const directoryPath = slot(root, candidate);
          if (existsSync(directoryPath)) {
            step = 'prepare';
            directory(directoryPath);
            const stored = pin(
              read(join(directoryPath, 'manifest.json')),
              process.arch
            );
            if (JSON.stringify(stored) !== JSON.stringify(candidate))
              throw new Error('Wrong staged build');
            compatible(
              current,
              await verify(join(directoryPath, NAME), candidate),
              candidate
            );
            if (!unchanged()) return;
            if (host.attach) await stillOffered(offer.authority);
            if (!unchanged() || offer.record.expires <= Date.now()) return;
            status = 'ready';
          } else status = 'available';
        }
      } finally {
        refresh();
      }
    }
    if (
      intent === 'check' ||
      intent === 'accept' ||
      (host.attach && prefs.prompt && !manual) ||
      !pending ||
      settings !== pendingSettings ||
      (!manual && !prefs.autoInstall && !prefs.prompt)
    )
      return;
    step = 'install';
    const offer = pending;
    const { authority, record } = offer;
    const candidate = record.pin;
    const folder = slot(root, candidate);
    const staged = existsSync(folder);
    if (!staged && !prefs.prompt) return;
    if (existsSync(join(folder, 'attempted')) || (await host.refused())) return;
    // Whoever quits again and again must get out, so only a press skips this.
    if (intent !== 'install' && isPutOff(folder)) return;
    const window = host.current();
    if (!window) return;
    stays.begin(manual ? (intent === 'quit' ? 'quit' : 'press') : 'idle');
    const clear = () => {
      if (!unchanged() || pending !== offer || Date.now() >= record.expires)
        return stays.because('offer');
      if (!mayBegin() || window !== host.current()) return false;
      if (window.canQuitForUpdate?.(manual) !== true) return false;
      if (!stays.blocked(host.blocked())) return false;
      if (isLocked() || hasQuestion()) return stays.because('question');
      if (!BaseWindow.getAllWindows().every((w) => w === window.window))
        return stays.because('window');
      const pages = webContents.getAllWebContents();
      if (pages.some((page) => page.isDestroyed())) return false;
      if (pages.some((page) => isMeetPage(page.getURL())))
        return stays.because('call');
      return (
        !pages.some((page) => page.isCurrentlyAudible()) ||
        stays.because('sound')
      );
    };
    const key = authority.tip + settings;
    if (!clear()) return;
    if (!manual && prefs.prompt && accepted !== key) {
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
    if (
      !host.attach &&
      intent === 'install' &&
      !(await ask(window, candidate.build, true))
    )
      return;
    // A press or a quit has decided it. Only an app that leaves by itself
    // waits until nobody works.
    const idle = () =>
      clear() && (manual || activity.quietFor(60) || stays.because('used'));
    // Only a look: nothing may come to the front of a window that closes.
    const { planner } = window;
    if (!idle() || !planner?.ready()) return;
    if (!(await planner.healthy()) || !idle()) return;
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
      return stays.because('offer');
    }
    if (!idle() || (await host.refused()) || !mayBegin()) return;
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
      await window.quitForUpdate?.(
        () => {
          if (!idle() || !helper.ready() || !planner.ready()) return false;
          // It asks GitHub once the app is gone, so this is the last look.
          app.once('quit', () =>
            mayBegin() ? helper.commit() : helper.cancel()
          );
          committing = true;
          armed = true;
          return true;
        },
        undefined,
        manual
      );
    } finally {
      if (!armed) helper.cancel();
    }
    return armed;
  };
  const run = async (intent: Intent) => {
    if (
      !proven ||
      busy ||
      committing ||
      (intent !== 'tick' && (hasQuestion() || isLocked()))
    )
      return false;
    busy = true;
    const started = generation;
    try {
      const armed = (await check(intent)) === true;
      stays.end(armed);
      // It stops without a word once the offer has ended.
      if (!armed) lapse();
      return armed;
    } catch (error) {
      if (started === generation) {
        const hasLapsed = lapse();
        pending = undefined;
        if (hasLapsed) {
          due = deadline(15);
          console.info('[updates] The offer ended meanwhile');
        } else if (error instanceof OfferExpired) {
          // Not "none": a newer version may be there without being offered. The
          // time of the last successful check stays, so a long gap is noticed.
          due = deadline(60);
          status = 'unoffered';
          offerEndedAt = error.endedAt;
          console.info('[updates] No current offer');
        } else {
          due = deadline(15);
          status = 'failed';
          why = whyFailed(error);
          console.warn(`[updates] Failed: ${step}, ${why}`);
        }
      }
      return false;
    } finally {
      stays.end(false);
      busy = false;
      notify?.();
    }
  };
  const tick = () => {
    void run('tick');
  };
  if (host.attach) {
    notify = host.attach({
      read() {
        const prefs = preferences(root);
        const valid =
          pending &&
          pending.record.expires > Date.now() &&
          pendingSettings === JSON.stringify(prefs);
        // Also between two looks, whatever was being done with the offer.
        const end = endOf() ?? (status === 'unoffered' && offerEndedAt);
        const hasFailed = status === 'failed' && !end;
        return {
          is: end
            ? 'unoffered'
            : (status === 'ready' || status === 'available') && !valid
              ? 'idle'
              : status,
          progress,
          ...(end && { offerEndedAt: end }),
          failed: hasFailed ? step : null,
          why: hasFailed ? why : null,
          canRetry: hasFailed && !error && !isSpent,
          current: currentBuild,
          available: valid && pending ? pending.record.pin.build : null,
          checkedAt: checkStatus(root, Date.now()).last ?? null,
          auto: Object.values(prefs).some(Boolean),
          when: selected(prefs),
          modes: ['idle', 'ask', 'quit'],
          enrollment: enrolled ? 'enrolled' : 'unknown',
        };
      },
      prefer(next) {
        if (committing || isLocked() || hasQuestion())
          throw new Error('Update choice unavailable');
        save(root, 'switches', choice(next));
        generation++;
        pending = undefined;
        asked = accepted = undefined;
        due = 0;
        status = 'idle';
        refresh();
        tick();
      },
      enroll,
      check() {
        void run('check');
      },
      retry() {
        if (status === 'failed') void run('check');
      },
      accept(version) {
        if (pending?.record.pin.build === version) void run('accept');
      },
      install: () => run('install'),
    });
    let deferredQuit = false;
    app.prependListener('before-quit', (event) => {
      if (
        deferredQuit ||
        event.defaultPrevented ||
        committing ||
        busy ||
        !proven ||
        !ready() ||
        !preferences(root).onQuit ||
        !host.current()?.canQuitForUpdate?.(true) ||
        host.blocked()
      )
        return;
      event.preventDefault();
      deferredQuit = true;
      // Whoever quits has quit, so the window goes at once. The ordinary way
      // asks about unsaved work, and the update stays ready for the next time.
      const window = host.current()?.window;
      window?.hide();
      const late = delay(QUIT_LIMIT_MS, false, { ref: false });
      void Promise.race([run('quit'), late])
        .then(async (armed) => {
          if (armed) return;
          app.quit();
          // It is still there only if somebody is being asked something.
          await delay(ASKED_MS, null, { ref: false });
          if (window && !window.isDestroyed()) window.show();
        })
        .finally(() => {
          deferredQuit = false;
        });
    });
  }
  refresh();
  setTimeout(
    () => {
      // Not in the first start after an exchange, and not if this app stayed.
      if (proven && !trial) void discardLeft(root, live);
      tick();
      setInterval(tick, 30_000).unref();
      powerMonitor.on('resume', tick);
    },
    trial ? 120_000 : 15_000
  ).unref();
}
