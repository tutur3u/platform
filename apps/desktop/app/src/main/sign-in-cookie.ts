import { account } from './active-account.ts';
import { type SignInNews, watchSignIn as watch } from './sign-in-watch.ts';

/** Follows the sign-in of the web apps. The result ends it. */
export function watchSignIn(news: SignInNews): () => void {
  return account.follow(watch({ read: () => account.read(), ...news }));
}
