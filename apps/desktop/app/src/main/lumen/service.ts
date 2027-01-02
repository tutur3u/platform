import { watchRecovery, type Tell } from './recovery.ts';
import { join } from 'node:path';
import {
  answerProjects,
  isWritingOwn,
  knownIdle,
  nativeSession,
  sending,
} from '../engine/answers.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Language } from '../../page/dates.ts';
import { SOURCE } from '../../shared/build.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import {
  type Contract,
  type Engine,
  type Session,
  EngineRefused,
  startEngine,
  throwAway,
} from './engine.ts';

/**
 * Lumen's engine for the app's own pages, and no page of Lumen: this file opens
 * no view and knows none. The secret of a session stays in the main process.
 */
export type LumenService = {
  readonly disabled?: boolean;
  /** Null unless the engine runs, was checked, and is still the same one. */
  readonly session: Session | null;
  /**
   * Never throws. False: it doesn't run. Two calls share one start. Nobody
   * waits for a start in the `background`, so a refused engine opens no box over
   * the app. Damaged data is still said at once.
   */
  open(current?: () => boolean, background?: boolean): Promise<boolean>;
  /** Asked before a call changes something or hands something over. */
  maySend(): Promise<boolean>;
  /** Before a key is handed over: only a clear yes of this moment counts. */
  maySendKey(): Promise<boolean>;
  /** False: an answer is still being written, and the person waits for it. */
  mayClose(unattended?: boolean): Promise<boolean>;
  /** Resolves when nothing of the engine is left. */
  close(): Promise<void>;
};

export type LumenServiceHost = {
  disabled?(): boolean;
  /** Offline mode: nothing may start now. It is no fault, and it passes. */
  isQuiet?(): boolean;
  /** False while Offline mode comes on. What runs goes on until it is closed. */
  mayStart?(): boolean;
  nativeChatOnly?: boolean;
  notifyRecovery?: Tell;
  /** Lumen's folder of this app, inside its own data folder. */
  folder: string;
  /** The engine's program, outside the archive. */
  engine: string;
  /** Only the packaged app reaches the person's keychain. */
  keychain: boolean;
  /** Said to the engine before it starts. See `EngineOptions`. */
  offline: boolean;
  /** Null if Lumen may keep data. Any other answer starts nothing at all. */
  refused(): Promise<string | null>;
  /** Shows a question over the window. The answer is the button's number. */
  ask(question: typeof STOPS.en.writing): Promise<number>;
  /** Read each time that something is said. */
  readonly language: Language;
  /** For tests: what the engine has to be. */
  contract?: Contract;
  signedIdentity?(): Promise<string>;
  verifier?(
    digest: string
  ): Promise<(pid: number, parent: number) => Promise<void>>;
  idleSeconds?(): number;
  report?(reason: string, milliseconds: number): void;
};

export const VERIFICATION_REFUSAL = {
  en: {
    message: 'Tuturuuu couldn’t verify the local engine.',
    detail:
      'Close and reopen Tuturuuu. If this happens again, reinstall the app from the official download page.',
    buttons: ['OK'],
  },
  vi: {
    message: 'Tuturuuu không thể xác minh bộ máy xử lý trên máy này.',
    detail:
      'Hãy đóng và mở lại Tuturuuu. Nếu lỗi vẫn xảy ra, hãy cài lại ứng dụng từ trang tải xuống chính thức.',
    buttons: ['Đóng'],
  },
};
const INTERRUPTED = {
  en: {
    message: 'Tuturuuu couldn’t finish checking the local engine.',
    detail: 'Try opening it again in a moment.',
    buttons: ['OK'],
  },
  vi: {
    message: 'Tuturuuu chưa thể kiểm tra xong bộ máy xử lý trên máy này.',
    detail: 'Vui lòng thử mở lại sau ít phút.',
    buttons: ['Đóng'],
  },
};
const BUTTONS = {
  en: ['Go back', 'Leave anyway'],
  vi: ['Quay lại', 'Vẫn rời đi'],
};
/** The first button stays. */
const STOPS = {
  en: {
    writing: {
      message: 'Chat is still writing an answer.',
      detail:
        'Leaving now stops it. What the answer says so far may not be saved.',
      buttons: BUTTONS.en,
    },
    unknown: {
      message: 'Chat isn’t responding.',
      detail:
        'If it is still writing an answer, leaving now stops it, and what the answer says so far may not be saved.',
      buttons: BUTTONS.en,
    },
  },
  vi: {
    writing: {
      message: 'Chat vẫn đang viết câu trả lời.',
      detail:
        'Rời đi bây giờ sẽ dừng việc này. Phần câu trả lời đã viết có thể không được lưu.',
      buttons: BUTTONS.vi,
    },
    unknown: {
      message: 'Chat không phản hồi.',
      detail:
        'Nếu Chat vẫn đang viết câu trả lời, rời đi bây giờ sẽ dừng việc này và phần đã viết có thể không được lưu.',
      buttons: BUTTONS.vi,
    },
  },
};

/** How the app was started can't change, but its files on the disk can. */
const CHECKED_FOR_MS = 10 * 60_000;
/** The window is closing, so a busy engine doesn't hold it for longer. */
const ASK_LIMIT_MS = 2_000;
/** An engine that has long done nothing can need a moment, so it is asked once more. */
const ASK_AGAIN_AFTER_MS = 1_000;
/** One page asks for several things at once. They share one refusal of the engine. */
const REFUSED_FOR_MS = 3_000;
/** What the engine that came with this app says of itself. */
const PACKED: Contract = { native: true, version: null, format: SOURCE.format };

export function createLumenService(host: LumenServiceHost): LumenService {
  let engine: Engine | null = null;
  let session: Session | null = null;
  /** Why the last start was refused. It can pass, so one refusal says nothing yet. */
  let doubted: Parameters<Tell>[0] | undefined;
  /** Two fresh starts in a row were refused for one reason. Only a page's request tries again. */
  let blocked = false;
  let refusedAt = 0;
  let pending: Parameters<Tell>[0] | undefined;
  let presenting = false;
  let requested = false;
  const explain = async () => {
    if (!pending || isLocked() || !host.notifyRecovery) return;
    if (presenting) {
      requested = true;
      return;
    }
    presenting = true;
    try {
      do {
        requested = false;
        const mine = turn;
        const current = () => blocked && turn === mine && !isLocked();
        const said: Parameters<Tell>[0] = pending;
        // Another reason that came meanwhile still has to be said.
        if ((await host.notifyRecovery(said, [], current)) && pending === said)
          pending = undefined;
      } while (requested && pending && !isLocked());
    } catch {
      /* A closing window can interrupt display. */
    } finally {
      presenting = false;
    }
  };
  let monitoring: AbortController | undefined;
  let opening: Promise<boolean> | null = null;
  const demand = new Set<() => boolean>();
  /** Somebody waits for the start that is under way. */
  let isAwaited = false;
  const wanted = () =>
    [...demand].some((current) => {
      try {
        return current();
      } catch {
        return false;
      }
    });
  /** Everything that is stopping. Nothing starts before it is gone. */
  let ending: Promise<unknown> = Promise.resolve();
  /** Counts what ends a start: a closing, and a lock. */
  let turn = 0;
  let check: { at: number; answer: Promise<string | null> } | null = null;

  /** Null only after a clear yes. */
  const reason = async (age = -1): Promise<string | null> => {
    if (!check || Date.now() - check.at > age)
      check = {
        at: Date.now(),
        answer: host.refused().catch(() => 'unknown'),
      };
    const why = await check.answer;
    if (why !== null) check = null;
    return why;
  };

  let reportActiveRefusal: (() => void) | undefined;
  const stop = () => {
    monitoring?.abort();
    monitoring = undefined;
    reportActiveRefusal = undefined;
    const last = engine;
    engine = null;
    session = null;
    ending = Promise.allSettled([ending, last?.stop()]);
  };

  const disabled = () => {
    try {
      return host.disabled?.() ?? false;
    } catch {
      return true;
    }
  };

  const isStopped = () => disabled() || (host.isQuiet?.() ?? false);

  const start = async (): Promise<boolean> => {
    const mine = turn;
    // Once published, a session belongs to this app, not its first page.
    let admitted = false;
    const isOver = () =>
      turn !== mine || isLocked() || isStopped() || (!admitted && !wanted());
    await ending;
    let isCounted = false;
    let notified = false;
    function verificationFailed(interrupted = false) {
      if (notified || !isAwaited || isOver()) return;
      notified = true;
      void host
        .ask((interrupted ? INTERRUPTED : VERIFICATION_REFUSAL)[host.language])
        .catch(() => {});
    }
    const trusted = async () => {
      if (isOver()) return false;
      const why = await reason();
      if (why === 'signature') verificationFailed();
      if (why === 'slow' || why === 'unknown') verificationFailed(true);
      return why === null && !isOver();
    };
    if (!(await trusted())) return false;
    const refusedData = (error: unknown) => {
      if (
        error instanceof EngineRefused &&
        error.why !== 'folder-is-a-link' &&
        !isCounted &&
        turn === mine
      ) {
        // The end of the engine and its missing answer are one refusal.
        isCounted = true;
        refusedAt = performance.now();
        if (doubted !== error.why) {
          doubted = error.why;
          return;
        }
        // Said after each proven refusal: a page asked, and it has to hear why.
        pending = error.why;
        blocked = true;
        void explain();
      }
    };
    let made: Engine;
    try {
      // Samples that an older version left behind when it was killed.
      const samples = join(host.folder, 'samples-only');
      await throwAway(samples, host.engine).catch(() => {});
      if (isOver()) return false;
      const identity = await host.signedIdentity?.().catch((error) => {
        verificationFailed();
        throw error;
      });
      const verify =
        identity && host.verifier
          ? await host.verifier(identity).catch((error) => {
              verificationFailed();
              throw error;
            })
          : undefined;
      if (host.signedIdentity && (!identity || !verify)) {
        verificationFailed();
        return false;
      }
      if (isOver()) return false;
      made = await startEngine({
        maySpawn: () => !isOver(),
        identity,
        ...(verify
          ? {
              approval: {
                current: () => !isOver(),
                refused: verificationFailed,
                async check(pid: number, parent: number) {
                  if (isOver() || (await host.refused()) !== null || isOver())
                    throw new Error('Inactive session');
                  await verify(pid, parent);
                },
              },
            }
          : {}),
        folder: host.folder,
        program: host.engine,
        keychain: host.keychain,
        offline: host.offline,
        contract: host.contract ?? PACKED,
      });
    } catch (error) {
      if (!isOver()) refusedData(error);
      return false;
    }
    if (isOver()) {
      await made.stop();
      return false;
    }
    engine = made;
    reportActiveRefusal = () => {
      isAwaited = true;
      verificationFailed();
    };
    // It crashed, or somebody ended it. The next call may start another.
    void made.gone.then(() => {
      if (engine !== made) return;
      if (made.refusal) refusedData(new EngineRefused(made.refusal));
      stop();
    });
    const found = await made.ready.catch((error) => {
      refusedData(error);
      return null;
    });
    // The files may have changed while it started, and the lock may have come.
    const isFine = found !== null && (await trusted());
    if (engine !== made) {
      // Whoever closed it before it was there had nothing to stop.
      await made.stop();
      return false;
    }
    if (!isFine || isOver()) {
      stop();
      await ending;
      return false;
    }
    if (host.nativeChatOnly) nativeSession(found);
    admitted = true;
    session = found;
    doubted = undefined;
    blocked = false;
    pending = undefined;
    if (found.launch && host.notifyRecovery) {
      monitoring = new AbortController();
      watchRecovery(
        found,
        found.launch.home,
        found.launch.offline,
        () => session === found && !isLocked(),
        host.notifyRecovery,
        monitoring.signal,
        found.launch.recovery
      );
    }
    return true;
  };

  // A start that is under way when the app locks doesn't go on behind it. An
  // engine that runs already goes on with its answer; no page reaches it.
  onLockNews(() => {
    if (!isLocked()) {
      void explain();
      return;
    }
    if (session) return;
    turn += 1;
    if (engine) stop();
  });

  const isWriting = async (engine: Session) => {
    const { origin, secret } = engine;
    const signal = AbortSignal.timeout(ASK_LIMIT_MS);
    for (const project of answerProjects(engine)) {
      const answer = await fetch(`${origin}/api/answers`, {
        headers: {
          'x-lumen-token': secret,
          ...(project !== null && { 'x-lumen-project': project }),
        },
        redirect: 'error',
        signal,
      });
      if (!answer.ok) return 'error';
      const list: unknown = await answer.json();
      if (!Array.isArray(list)) return 'invalid';
      if (
        list.some((one) => one?.state === 'waiting' || one?.state === 'writing')
      )
        return 'writing';
      if (list.some((one) => one?.state !== 'done' && one?.state !== 'failed'))
        return 'invalid';
    }
    return 'clear';
  };

  return {
    get disabled() {
      return disabled();
    },
    get session() {
      return isStopped() ? null : session;
    },
    open(current = () => true, background = false) {
      if (isStopped() || isLocked()) return Promise.resolve(false);
      if (session) return Promise.resolve(true);
      if (host.mayStart?.() === false) return Promise.resolve(false);
      if (blocked) {
        // Every start looks at the files anew before it writes anything, so
        // files that somebody put back need no restart of the app.
        if (background || performance.now() - refusedAt < REFUSED_FOR_MS) {
          if (!background) void explain();
          return Promise.resolve(false);
        }
      }
      demand.add(current);
      if (!opening) isAwaited = false;
      if (!background) isAwaited = true;
      if (opening) return opening;
      const asked = turn;
      const before = doubted;
      const mine: Promise<boolean> = start()
        .then((isOpen) => {
          // A first refusal is checked at once by a start of its own.
          const isNew = doubted !== undefined && doubted !== before;
          return isOpen || !isNew || turn !== asked ? isOpen : start();
        })
        .finally(() => {
          if (opening === mine) {
            demand.clear();
            opening = null;
          }
        });
      opening = mine;
      return mine;
    },
    async maySend() {
      const asked = session;
      if (!asked || isStopped()) return false;
      // After the yes at the start only the app's files can still change. Any
      // other answer means that a busy computer gave none in time.
      if ((await reason(CHECKED_FOR_MS)) === 'signature' && session === asked) {
        reportActiveRefusal?.();
        stop();
      }
      return !isStopped() && session === asked;
    },
    async maySendKey() {
      const asked = session;
      if (!asked || isStopped()) return false;
      const why = await reason();
      if (why === 'signature' && session === asked) {
        reportActiveRefusal?.();
        stop();
      }
      return why === null && !isStopped() && session === asked;
    },
    async mayClose(unattended = false) {
      const words = host.language === 'vi' ? STOPS.vi : STOPS.en;
      // The engine doesn't know of an answer that the app itself writes, and it may have started again meanwhile.
      if (isWritingOwn())
        return !unattended && (await host.ask(words.writing)) === 1;
      if (unattended && opening) return false;
      if (!session) return true;
      const asked = session;
      const pending = sending(asked);
      if (!unattended && knownIdle(asked)) return true;
      const idle = () => (host.idleSeconds?.() ?? 0) >= 3600;
      let writing = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt >= 2 && !idle()) break;
        const start = performance.now();
        const reason = await isWriting(asked).catch((error: unknown) =>
          error instanceof Error && error.name === 'TimeoutError'
            ? 'late'
            : 'error'
        );
        host.report?.(reason, Math.round(performance.now() - start));
        if (!session) return true;
        if (session !== asked) return false;
        if (reason === 'clear' && !pending && !sending(asked)) return true;
        if (reason === 'writing') {
          writing = true;
          break;
        }
        if (attempt === 4 || (attempt >= 1 && !idle())) break;
        const pause = Math.max(
          0,
          ASK_LIMIT_MS + ASK_AGAIN_AFTER_MS - (performance.now() - start)
        );
        await Promise.race([engine?.gone, sleep(pause)]);
        if (!session) return true;
        if (session !== asked) return false;
      }
      if (unattended) return false;
      if (!writing && knownIdle(asked)) return true;
      const question = writing ? words.writing : words.unknown;
      return (await host.ask(question)) === 1;
    },
    async close() {
      // On macOS the same service survives the last window. An unseen
      // refusal still explains why the next open cannot launch the engine.
      turn += 1;
      const last = opening;
      stop();
      await last?.catch(() => {});
      await ending;
    },
  };
}
