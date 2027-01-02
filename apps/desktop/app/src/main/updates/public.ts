import {
  UPDATE_TIMES,
  type UpdateDriver,
  type UpdateFault,
  type UpdateNews,
  type UpdateStep,
} from '../../shared/updates.ts';
import { mayBegin } from '../offline/under-way.ts';
import { isNewer, readRelease } from '../update-notice.ts';
import type { Updater } from '../updater.ts';
import type { ChoiceFile } from './choice-file.ts';

type Host = {
  updater: Updater;
  /** Of this app. */
  version: string;
  file: ChoiceFile;
  /**
   * The file of the feed, which only says what is there. Empty for an answer
   * without it. It throws if there was no answer.
   */
  load(): Promise<string>;
  /** False only if this Mac surely has no connection. */
  isOnline(): boolean;
  /** Runs before macOS looks by itself, with what `load` gave. */
  looks(text: string): void;
  /** Nobody works with the app, and nothing in it would be cut off. */
  isIdle(): boolean;
  /** Closes the app without a person, if it is still idle then. */
  restart(): Promise<void>;
  /** Closes the app because the person asked for it. */
  installNow(): boolean | Promise<boolean>;
  changed(): void;
  now?: () => number;
};

/** The states in which the new version is named. */
const NAMED: readonly UpdateNews['is'][] = [
  'available',
  'loading',
  'ready',
  'failed',
];

/**
 * The public versions. macOS loads a new version as soon as it looks for one, and
 * installs whatever it has loaded at the next quit. So "Ask first", and a look by
 * hand while updates are off, only read the file until the person has said yes.
 * macOS tells nobody how much it has loaded, so the progress is never known.
 */
export function createPublicUpdates({
  updater,
  version,
  file,
  now = Date.now,
  ...host
}: Host) {
  /** What our own look found. Null once macOS looks. */
  let own: 'checking' | 'none' | 'available' | 'failed' | null = null;
  /** macOS was asked, and what it says is still about the look before. */
  let isHanded = false;
  let found: string | null = null;
  /** The person said yes to it, and it is not here yet. */
  let accepted: string | null = null;
  let fault: UpdateFault | null = null;
  /** The step in which macOS stopped. */
  let step: UpdateStep = 'check';
  /** The file as it was read last. */
  let text = '';
  let isLooking = false;
  let isRestarting = false;
  let before = updater.now?.is;
  /** Rises with every choice, so an answer for an older one counts no more. */
  let turn = 0;

  const state = () => {
    const is = updater.now?.is ?? 'idle';
    if (is === 'ready') return is;
    if (isHanded) return accepted ? 'loading' : 'checking';
    // macOS looks once more before it loads. The person has chosen by then.
    if (accepted && !own && (is === 'checking' || is === 'idle'))
      return 'loading';
    return own ?? is;
  };
  const isBusy = () => ['checking', 'loading', 'ready'].includes(state());
  const become = (is: typeof own) => {
    own = is;
    host.changed();
  };

  const load = () => {
    // Offline mode came on meanwhile, so macOS would ask nobody.
    if (!mayBegin()) {
      fault = 'offline';
      return become('failed');
    }
    host.looks(text);
    // It looks for nothing more after a version that is not ours.
    isHanded = !updater.isRefused;
    become(null);
    updater.check();
  };

  const look = async (byHand: boolean) => {
    const { auto, when } = file.now;
    if ((!auto && !byHand) || isLooking || isBusy()) return;
    if (!byHand && (!mayBegin() || updater.isDeclined)) return;
    if (byHand) updater.again();
    isLooking = true;
    accepted = null;
    const mine = turn;
    const asks = !auto || when === 'ask';
    // A look by the clock leaves an offer in its place until it knows better.
    const isQuiet = !byHand && own === 'available';
    const last = { own, fault };
    if (!isQuiet) become('checking');
    try {
      fault = null;
      text = await host.load().catch(() => {
        fault = 'offline';
        return '';
      });
      if (mine !== turn) {
        if (isQuiet) return;
        // Nothing was found out. macOS may still hold an answer from before the
        // last one, so what was shown before this look comes back.
        fault = last.fault;
        return become(last.own);
      }
      const release = readRelease(text);
      if (!release) fault ??= 'server';
      else found = isNewer(release.version, version) ? release.version : null;
      if (!asks) return load();
      if (!release) return isQuiet ? undefined : become('failed');
      file.checked(now());
      become(found ? 'available' : 'none');
    } finally {
      isLooking = false;
      // Somebody chose something else meanwhile, so it looks as they want.
      if (mine !== turn) void look(false);
    }
  };

  /** Every half minute: restarts once nobody works, if the person wants that. */
  const settle = async () => {
    const { auto, when } = file.now;
    if (state() !== 'ready' || !auto || when !== 'idle') return;
    if (isRestarting || !host.isIdle()) return;
    isRestarting = true;
    try {
      await host.restart();
    } finally {
      isRestarting = false;
    }
  };

  const whyFailed = (): UpdateFault => {
    if (own) return fault ?? 'unknown';
    if (updater.isRefused) return 'refused';
    if (updater.isDeclined) return 'declined';
    return fault ?? (host.isOnline() ? 'unknown' : 'offline');
  };

  const driver: UpdateDriver = {
    read() {
      const { auto, when, checkedAt } = file.now;
      const is = state();
      const hasFailed = is === 'failed';
      return {
        ...{ is, auto, when, checkedAt },
        current: version,
        available: NAMED.includes(is) ? found : null,
        progress: null,
        failed: hasFailed ? (own ? 'check' : step) : null,
        why: hasFailed ? whyFailed() : null,
        canRetry: hasFailed && !updater.isRefused,
        modes: UPDATE_TIMES,
        enrollment: null,
      };
    },
    prefer(choice) {
      file.choose(choice);
      turn += 1;
      if (choice.auto) void look(false);
    },
    check: () => void look(true),
    retry() {
      if (state() !== 'failed' || updater.isRefused) return;
      // The person has said yes already, so it does not ask again.
      if (accepted) {
        updater.again();
        load();
      } else void look(true);
    },
    accept(wanted) {
      if (own !== 'available' || wanted !== found) return;
      // A look on its way must not bring the question back.
      turn += 1;
      accepted = wanted;
      fault = null;
      load();
    },
    install: async () => state() === 'ready' && host.installNow(),
  };
  return {
    driver,
    /** By the clock. */
    look: () => look(false),
    settle,
    /** The updater of macOS has other news. */
    heard() {
      const is = updater.now?.is;
      // The same answer again, such as a second failure, is an answer too.
      const isAnswer = isHanded;
      isHanded = false;
      if (is === before && !isAnswer) return;
      if (is === 'failed') {
        const wasLoading = before === 'loading' || accepted !== null;
        step = wasLoading ? 'download' : 'check';
        if (updater.isRefused) step = 'prepare';
        else if (updater.isDeclined) step = 'install';
      }
      before = is;
      if (is === 'none' || is === 'loading') file.checked(now());
      if (is === 'none') found = accepted = null;
    },
  };
}
