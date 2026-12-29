import { RESTORE_LOCAL_DRAFTS } from '../draft-restoration.ts';
import { session } from 'electron';
import { SESSION_PARTITION, START_URL } from '../config.ts';
import { isLocked } from '../lock/state.ts';
import { watchSignIn } from '../sign-in-watch.ts';
import { type KeptHost, KeptText } from './kept-text.ts';

/**
 * Whose text Chat may show: the account on the website, null for nobody, and
 * undefined while the sign-in changes or can't be read. Then no text is shown.
 */
function chatAccount(
  changed: () => void,
  changing: () => void,
  settledAgain: () => void,
  onExpiry?: (until: number) => void,
  bindRetry?: (retry: () => void) => void
) {
  const { cookies } = session.fromPartition(SESSION_PARTITION);
  let person: string | null | undefined;
  let settled: string | null | undefined;
  const signIn = watchSignIn({
    onExpiry,
    read: () => cookies.get({ url: START_URL }),
    onChanging() {
      person = undefined;
      changing();
    },
    onSettled(next) {
      person = next === undefined ? undefined : (next?.person ?? null);
      // A cookie renewal can end with the same person still signed in.
      if (person !== undefined && person === settled) return settledAgain();
      settled = person;
      changed();
    },
  });
  bindRetry?.(() => signIn.retry());
  cookies.on('changed', (_event, cookie) => signIn.changed(cookie));
  return () => person;
}

/** The texts of Chat that weren't sent. They follow whoever is signed in. */
export function keptForAccount(host: {
  /** Somebody else may be signed in, and the texts have followed already. */
  changed(): void;
  /** Nobody can tell who is signed in until it has settled. */
  changing?(): void;
  renewed?(): void;
  onExpiry?(until: number): void;
  bindRetry?(retry: () => void): void;
  restart?: KeptHost['restart'];
}): KeptText {
  const kept = new KeptText({
    ...(RESTORE_LOCAL_DRAFTS && host.restart ? { restart: host.restart } : {}),
    person: chatAccount(
      () => {
        kept.follow();
        host.changed();
      },
      () => host.changing?.(),
      () => host.renewed?.(),
      host.onExpiry,
      host.bindRetry
    ),
    isOpen: () => !isLocked(),
  });
  return kept;
}

let unsent: KeptText | undefined;
export const hasUnsent = () => unsent?.hasUnsent ?? false;
export const hasUnsentOfAccount = () => unsent?.hasUnsentOfAccount ?? false;
/** The one place for them. It outlives a page and a window. */
export const unsentTexts = (
  host: Parameters<typeof keptForAccount>[0]
): KeptText => (unsent ??= keptForAccount(host));
