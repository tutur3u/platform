import type { Notice } from '../data/notices';
import { ApiError, type ApiFailure, type ParentApi } from '../data/parent-api';
import type { Language } from '../l10n/strings';
import type { PushClient, PushPermission } from '../push/push-client';
import type { LoadStatus } from './parent-controller';
import { Store } from './store';

export type NoticesState = {
  notices: Notice[];
  status: LoadStatus;
  failure: ApiFailure | null;
  push: PushPermission;
};

export type NoticeApi = Pick<
  ParentApi,
  'notices' | 'markNoticesRead' | 'saveDevice' | 'removeDevice'
>;

const empty: NoticesState = {
  notices: [],
  status: 'idle',
  failure: null,
  push: 'unavailable',
};

export const unreadCount = ({ notices }: NoticesState): number =>
  notices.filter(({ read }) => !read).length;

/** How long a sign-out waits for the phone to say where its alerts go. */
const ASK_MS = 500;
/** How long it then waits for the server and the phone to stop them. */
const FORGET_MS = 2_000;

/** What `work` gives in time; null when it fails or takes longer. */
async function within<T>(work: Promise<T>, limitMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  try {
    return await Promise.race([work.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Stops the center's alerts on this phone. A sign-out waits for it, so every
 * step ends after a moment, and a late answer starts nothing: the next parent
 * may be signed in by then. `known` is the token the server has, if the app
 * knows it. Without one the phone is asked, because an earlier start of the app
 * may have registered it. The phone stops its alerts even when it gives no
 * token or the server cannot be reached.
 */
export async function forgetPhone(
  api: Pick<NoticeApi, 'removeDevice'>,
  push: PushClient,
  known: string | null
): Promise<void> {
  let token = known;
  if (token === null) {
    const permission = await within(push.permission(), ASK_MS);
    if (permission !== null && permission !== 'granted') return;
    token = await within(
      push.token().then((device) => device.token),
      ASK_MS
    );
  }
  await within(
    Promise.allSettled([
      token === null ? undefined : api.removeDevice(token),
      push.forget(),
    ]),
    FORGET_MS
  );
}

/** One signed-in parent's notices, and whether this phone gets alerts. */
export class Notices extends Store<NoticesState> {
  private generation = 0;
  private disposed = false;
  private language: Language | null = null;
  /** The token and language the server has for this phone. */
  private registered: { token: string; language: Language } | null = null;
  private readonly stopListening: () => void;

  constructor(
    private readonly api: NoticeApi,
    private readonly push: PushClient,
    private readonly onSessionLost: () => Promise<void>
  ) {
    super(empty);
    this.stopListening = push.onChange(() => {
      void this.refresh();
      void this.syncPush();
    });
  }

  /** Runs when a parent taps an alert. */
  readonly onTap = (listener: () => void): (() => void) =>
    this.push.onTap(listener);

  readonly refresh = async (): Promise<void> => {
    if (this.disposed) return;
    const generation = ++this.generation;
    // What was read stays on screen, so the count does not blink.
    this.patch({ status: 'loading', failure: null });
    try {
      const notices = await this.api.notices();
      if (generation === this.generation) {
        this.patch({ notices, status: 'ready' });
      }
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = error instanceof ApiError ? error.failure : 'malformed';
      // The list has no child in its address: not found is a server without it.
      this.patch({
        notices: [],
        status: 'failed',
        failure: failure === 'notFound' ? 'unavailable' : failure,
      });
      if (failure === 'unauthenticated') await this.onSessionLost();
    }
  };

  /** Shown as read at once; a failed request leaves them unread next time. */
  readonly markRead = async (ids: string[]): Promise<void> => {
    const { notices } = this.getSnapshot();
    const unread = notices.filter(({ id, read }) => !read && ids.includes(id));
    if (unread.length === 0) return;
    this.patch({
      notices: notices.map((notice) =>
        unread.includes(notice) ? { ...notice, read: true } : notice
      ),
    });
    await this.api
      .markNoticesRead(unread.map(({ id }) => id))
      .catch(() => undefined);
  };

  readonly markAllRead = (): Promise<void> =>
    this.markRead(this.getSnapshot().notices.map(({ id }) => id));

  readonly setLanguage = async (language: Language): Promise<void> => {
    this.language = language;
    await this.syncPush();
  };

  /** Asks the phone for permission, after the parent chose to turn alerts on. */
  readonly turnOnPush = async (): Promise<void> => {
    await this.push.request().catch(() => undefined);
    await this.syncPush();
  };

  /** Reads the phone's permission and tells the server where to send alerts. */
  readonly syncPush = async (): Promise<void> => {
    try {
      const push = await this.push.permission();
      this.patch({ push });
      const { language } = this;
      if (push !== 'granted' || !language || this.disposed) return;
      const { token, platform } = await this.push.token();
      if (
        this.disposed ||
        (this.registered?.token === token &&
          this.registered.language === language)
      ) {
        return;
      }
      await this.api.saveDevice({ token, platform, language });
      if (this.disposed) return;
      this.registered = { token, language };
    } catch {
      // Alerts are extra: the list still shows everything, and the next return
      // to the app tries again.
    }
  };

  /** The token the server has for this phone, when this start of the app sent it. */
  get phoneToken(): string | null {
    return this.registered?.token ?? null;
  }

  private patch(change: Partial<NoticesState>): void {
    if (!this.disposed) this.set({ ...this.getSnapshot(), ...change });
  }

  dispose(): void {
    this.generation++;
    this.set(empty);
    this.disposed = true;
    this.stopListening();
  }
}
