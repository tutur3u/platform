import { type Stay, stays } from './stays.ts';
import {
  type Channel,
  type ChannelDriver,
  type ChannelNews,
  UPDATE_TIMES,
  type UpdateDriver,
  type UpdateNews,
  type UpdateProgress,
  type UpdateSettings,
} from '../../shared/updates.ts';

export type UpdateControl = {
  read(): UpdateSettings;
  /** Null where the driver takes no Mac in. */
  readonly enroll: (() => void) | null;
  /** The result announces a change of the driver. */
  attach(driver: UpdateDriver): () => void;
  channels(driver: ChannelDriver): () => void;
  /** Turning it on begins with "When idle". False: nothing was changed. */
  auto(on: unknown): boolean;
  when(time: unknown): boolean;
  check(): boolean;
  /** False: nothing failed, or another try can't help. */
  retry(): boolean;
  /** Only for the version that was shown. */
  accept(version: unknown): boolean;
  install(): Promise<boolean>;
  /** False: the person said no. It throws if it did not work. */
  open(to: unknown): Promise<boolean>;
};

const PUBLIC: readonly Channel[] = ['stable', 'nightly'];
const PRIVATE: readonly Channel[] = ['canary', 'dev'];

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/** Null for numbers that can't be true, so nothing is drawn from them. */
function progressOf(value: UpdateProgress | null): UpdateProgress | null {
  if (!value || !isCount(value.done)) return null;
  const { done, total } = value;
  if (!isCount(total) || total === 0) return { done, total: null };
  return { done: Math.min(done, total), total };
}

/** Each field only in the state it belongs to, whatever the driver left there. */
function tidy(news: UpdateNews): UpdateNews {
  const hasFailed = news.is === 'failed';
  return {
    ...news,
    progress: news.is === 'loading' ? progressOf(news.progress) : null,
    ...(news.putOff !== undefined && {
      putOff: news.is === 'ready' && news.putOff,
    }),
    ...(news.size !== undefined && {
      size: news.is === 'loading' && Number(news.size) > 0 ? news.size : null,
    }),
    failed: hasFailed ? (news.failed ?? 'check') : null,
    why: hasFailed ? (news.why ?? 'unknown') : null,
    canRetry: hasFailed && news.canRetry,
  };
}

/**
 * The one store of how this app updates. The menu and Settings both read it and
 * change it here, so neither can show or save something else than the other.
 */
export function createUpdateControl({
  channel,
  changed,
  moved = changed,
}: {
  channel: Channel;
  changed(): void;
  /** Only more of the new version is here. This may come many times a second. */
  moved?(): void;
}): UpdateControl {
  let updates: UpdateDriver | null = null;
  let others: ChannelDriver | null = null;
  let opening: Channel | null = null;
  let isInstalling = false;
  /** Why the restart that was just asked for did not go ahead. */
  let stayed: Stay | null = null;

  const news = (): UpdateNews | null => {
    const now = updates?.read();
    return now ? tidy(now) : null;
  };
  const canAccept = () =>
    updates?.accept !== undefined && news()?.is === 'available';
  /** All but the progress, as it was announced last. */
  let told = '';
  const announce = () => {
    const now = news();
    const next = JSON.stringify({ ...now, progress: null });
    const isSame = next === told;
    told = next;
    if (isSame && now?.is === 'loading') moved();
    else changed();
  };
  const channels = (): ChannelNews => {
    const allowed: readonly Channel[] = others?.allowed() ?? [];
    // The app that runs is no secret to whoever runs it.
    const choices = [
      ...PUBLIC,
      ...PRIVATE.filter((one) => one === channel || allowed.includes(one)),
    ];
    const ready: readonly Channel[] = others?.ready() ?? [];
    return {
      ...{ current: channel, choices },
      ready: choices.filter((one) => ready.includes(one)),
      canOpen: others !== null,
      opening,
    };
  };
  const save = (choice: Parameters<UpdateDriver['prefer']>[0]) => {
    try {
      updates?.prefer(choice);
      return updates !== null;
    } catch {
      console.warn('[updates] The choice could not be saved');
      return false;
    } finally {
      changed();
    }
  };

  return {
    read() {
      const update = news();
      if (update?.is !== 'ready') stayed = null;
      // An engine that says nothing would hold back every later try as well, so
      // this one is told without a press too.
      const why = stayed ?? (stays.last === 'silent' ? 'silent' : null);
      return {
        ...{ update, canAccept: canAccept(), channels: channels() },
        stayed: update?.is === 'ready' ? why : null,
      };
    },
    get enroll() {
      const driver = updates;
      return driver?.enroll ? () => driver.enroll?.() : null;
    },
    attach(driver) {
      updates = driver;
      announce();
      return () => {
        if (updates === driver) announce();
      };
    },
    channels(driver) {
      others = driver;
      changed();
      return () => {
        if (others === driver) changed();
      };
    },
    auto(on) {
      const now = news();
      if (!now || typeof on !== 'boolean') return false;
      if (now.auto === on) return true;
      const when = now.modes.includes('idle') ? 'idle' : now.modes[0];
      return when ? save({ auto: on, when }) : false;
    },
    when(time) {
      const now = news();
      const when = UPDATE_TIMES.find((one) => one === time);
      if (!now?.auto || !when || !now.modes.includes(when)) return false;
      // The same choice again must not switch on more than an older one did.
      if (now.when !== when) return save({ auto: true, when });
      // macOS has taken the mark off, so the menu is drawn again.
      changed();
      return true;
    },
    check() {
      if (!updates) return false;
      updates.check();
      return true;
    },
    retry() {
      if (!updates || !news()?.canRetry) return false;
      updates.retry();
      return true;
    },
    accept(version) {
      const now = news();
      if (!updates?.accept || !canAccept()) return false;
      if (!now?.available || version !== now.available) return false;
      updates.accept(now.available);
      return true;
    },
    async install() {
      if (isInstalling || !updates || news()?.is !== 'ready') return false;
      isInstalling = true;
      stayed = null;
      stays.forget();
      changed();
      let isGoing = false;
      try {
        isGoing = await updates.install();
        return isGoing;
      } finally {
        isInstalling = false;
        // A restart that does not go ahead leaves everything as it is.
        if (!isGoing) stayed = stays.last ?? 'other';
        changed();
      }
    },
    async open(to) {
      const driver = others;
      const next = channels().choices.find((one) => one === to);
      if (!driver || !next || next === channel || opening)
        throw new Error('This channel can not be opened');
      opening = next;
      changed();
      try {
        if (PRIVATE.includes(next)) {
          // What the page showed may be old. Only an answer of now counts.
          await driver.refresh();
          if (!driver.allowed().some((one) => one === next))
            throw new Error('This channel is not allowed');
        }
        if (!driver.ready().includes(next))
          throw new Error('This channel has no file yet');
        return await driver.open(next);
      } finally {
        opening = null;
        changed();
      }
    },
  };
}
