import { session } from 'electron';
import { SESSION_PARTITION, START_URL } from './config.ts';
import { type SignInNews, watchSignIn as watch } from './sign-in-watch.ts';

/** Follows the sign-in of the web apps. The result ends it. */
export function watchSignIn(news: SignInNews): () => void {
  const { cookies } = session.fromPartition(SESSION_PARTITION);
  const signIn = watch({
    read: () => cookies.get({ url: START_URL }),
    ...news,
  });
  const onCookie = (_event: unknown, cookie: Electron.Cookie) =>
    signIn.changed(cookie);
  cookies.on('changed', onCookie);
  return () => void cookies.removeListener('changed', onCookie);
}
