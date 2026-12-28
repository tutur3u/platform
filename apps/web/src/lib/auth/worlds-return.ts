import { SHARED_APP_ORIGIN } from '@tuturuuu/utils/app-mounts';

const WORLDS_MOUNT = '/worlds';
const WORLDS_VERIFY_TOKEN = '/worlds/verify-token';

function isWorldsMountPath(pathname: string) {
  return pathname === WORLDS_MOUNT || pathname.startsWith(`${WORLDS_MOUNT}/`);
}

// undefined leaves unrelated returns to their own app. null rejects a malformed
// Worlds destination without falling back to Web's same-origin redirect.
export function resolveWorldsApexTarget(url: URL | null) {
  if (url?.origin !== SHARED_APP_ORIGIN || !isWorldsMountPath(url.pathname))
    return undefined;
  // Not tied to the active mount list, which also turns on links into Worlds:
  // sign-in has to work before those links do. The return stays on this origin.
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.getAll('nextUrl').length > 1
  )
    return null;

  // Worlds keeps its own PKCE state and consumes a mount-relative handoff.
  const next =
    url.pathname === WORLDS_VERIFY_TOKEN
      ? (url.searchParams.get('nextUrl') ?? WORLDS_MOUNT)
      : url.pathname + url.search;
  const pathname = next.split('?', 1)[0] ?? '';
  if (
    !isWorldsMountPath(pathname) ||
    pathname === WORLDS_VERIFY_TOKEN ||
    pathname.startsWith(`${WORLDS_VERIFY_TOKEN}/`) ||
    /%(?:25|2e|2f|5c)|[\\#]|\.\.|\/\//iu.test(pathname)
  )
    return null;
  const destination = URL.parse(next, SHARED_APP_ORIGIN);
  if (
    !destination ||
    destination.pathname !== pathname ||
    destination.hash ||
    destination.searchParams.has('nextUrl')
  )
    return null;

  return {
    appName: 'worlds',
    canonicalReturnUrl: destination.href,
    kind: 'internal',
    requiresToken: true,
    targetApp: 'worlds',
    verifyTokenPath: WORLDS_VERIFY_TOKEN,
  } as const;
}
