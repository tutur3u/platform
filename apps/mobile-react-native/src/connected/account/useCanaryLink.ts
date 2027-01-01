import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';

/**
 * The page of the invitation on the website, and the same page in the scheme of
 * the app. What follows after `?` or `#` is never read.
 */
const LINK =
  /^(?:https:\/\/tuturuuu\.com\/(?:(?:en|vi)\/)?|com\.tuturuuu\.app\.mobile(?:\.dev)?:\/\/)account\/canary\/?(?:[?#].*)?$/;

export const isCanaryLink = (url: string | null | undefined): boolean =>
  typeof url === 'string' && LINK.test(url);

/**
 * True once a link to the invitation opened the app, until `done` is called. A
 * link only leads to the page: it carries no account and gives no answer.
 */
export function useCanaryLink(): readonly [asked: boolean, done: () => void] {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    let open = true;
    const follow = (url: string | null | undefined) => {
      if (open && isCanaryLink(url)) setAsked(true);
    };
    const links = Linking.addEventListener('url', ({ url }) => follow(url));
    Linking.getInitialURL().then(follow, () => {});
    return () => {
      open = false;
      links.remove();
    };
  }, []);
  return [asked, useCallback(() => setAsked(false), [])];
}
