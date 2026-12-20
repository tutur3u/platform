export function resolveBootHandoffPath(
  href: string,
  basepath: string,
  origin: string
): string | null {
  let pathname: string;
  try {
    const parsed = new URL(href, origin);
    if (parsed.origin !== origin) return null;
    pathname = parsed.pathname;
  } catch {
    return null;
  }
  if (!basepath || basepath === '/') return pathname;
  if (pathname === basepath) return '/';
  if (pathname.startsWith(`${basepath}/`)) {
    return pathname.slice(basepath.length);
  }
  return null;
}

export function attachBootHandoff(
  router: {
    basepath: string;
    getMatchedRoutes: (
      pathname: string
    ) => readonly [unknown, Record<string, string>, unknown];
    navigate: (opts: { href: string }) => Promise<void>;
    subscribe: (event: 'onResolved' | 'onRendered', fn: () => void) => unknown;
  },
  win: {
    __roadmapBoot?: {
      ready?: (navigate: (href: string) => void) => void;
    };
    location: { assign: (url: string) => void; origin: string };
  }
) {
  let handedOff = false;
  const handoffBootLink = () => {
    if (handedOff) return;
    handedOff = true;
    win.__roadmapBoot?.ready?.((href: string) => {
      const routePath = resolveBootHandoffPath(
        href,
        router.basepath,
        win.location.origin
      );
      if (!routePath) {
        win.location.assign(href);
        return;
      }
      const [, rawParams, foundRoute] = router.getMatchedRoutes(routePath);
      const hasFuzzyRemainder =
        rawParams !== null &&
        typeof rawParams === 'object' &&
        Object.hasOwn(rawParams, '**');
      if (!foundRoute || hasFuzzyRemainder) {
        win.location.assign(href);
        return;
      }
      void router.navigate({ href }).catch(() => {
        win.location.assign(href);
      });
    });
  };
  router.subscribe('onResolved', handoffBootLink);
  router.subscribe('onRendered', handoffBootLink);
}
