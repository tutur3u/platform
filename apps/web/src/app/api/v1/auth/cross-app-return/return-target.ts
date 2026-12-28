import {
  MASTERMIND_APEX_CALLBACK,
  mastermindCallbackOf,
} from '@tuturuuu/auth/app-redeem-proof';
import { normalizeAuthRedirectPath } from '@tuturuuu/auth/proxy';
import { SHARED_APP_ORIGIN } from '@tuturuuu/utils/app-mounts';
import { getMountedAppVerifyTokenMatch } from '@tuturuuu/utils/internal-app-mounts';
import {
  type AppDomain,
  getAppDomainByUrl,
} from '@tuturuuu/utils/internal-domains';
import type { NextRequest } from 'next/server';
import { getExternalAppByReturnUrl } from '@/lib/app-coordination/external-apps';
import { matchesRegisteredCallbackPath } from '@/lib/auth/cross-app-pkce';
import { normalizeManagedTuturuuuReturnUrl } from '@/lib/auth/managed-tuturuuu-return-url';

type RegisteredOriginFallback = {
  appName: string;
  kind: 'registered-origin';
  origin: string;
};

type ResolvedCrossAppTarget = {
  /** Mastermind's apex-mount callback, admitted only behind its flag. */
  apexCallback?: boolean;
  appName: string;
  canonicalReturnUrl: string;
  kind: AppDomain['kind'] | 'managed-tuturuuu';
  /** Registry apps only: handoffs must be bound to an S256 challenge. */
  requirePkce?: boolean;
  requiresToken: boolean;
  targetApp: string;
  verifyTokenPath?: '/worlds/verify-token';
};

const WORLDS_MOUNT = '/worlds';
const WORLDS_VERIFY_TOKEN = '/worlds/verify-token';

function isWorldsMountPath(pathname: string) {
  return pathname === WORLDS_MOUNT || pathname.startsWith(`${WORLDS_MOUNT}/`);
}

export function decodeReturnUrl(returnUrl: string) {
  // Decode only an encoded outer URL to preserve nested query separators.
  if (!/^https?%3a/i.test(returnUrl)) return returnUrl;
  try {
    return decodeURIComponent(returnUrl);
  } catch {
    return returnUrl;
  }
}

function resolveWorldsApexTarget(url: URL): ResolvedCrossAppTarget | null {
  // Not tied to the active mount list, which also turns on links into Worlds:
  // sign-in has to work before those links do. The return stays on this origin.
  if (url.username || url.password) return null;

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
  if (!destination || destination.pathname !== pathname || destination.hash)
    return null;

  return {
    appName: 'worlds',
    canonicalReturnUrl: destination.href,
    kind: 'internal',
    requiresToken: true,
    targetApp: 'worlds',
    verifyTokenPath: WORLDS_VERIFY_TOKEN,
  };
}

/**
 * `https://tuturuuu.com/<base><nextPath>` without a trailing slash: the app
 * root is `https://tuturuuu.com/<base>`, never `…/<base>/`.
 */
function mountedAppReturnUrl(
  origin: string,
  basePath: string,
  nextPath: string
) {
  const rest =
    nextPath === '/' || nextPath.startsWith('/?') || nextPath.startsWith('/#')
      ? nextPath.slice(1)
      : nextPath;
  return `${origin}${basePath}${rest}`;
}

// A denied Worlds target must never fall through to the platform or registry.
export function mapConfiguredUrlToApp(
  returnUrl: string
): ResolvedCrossAppTarget | null | undefined {
  // Before the mounted-app and platform lookups: the apex path is
  // Mastermind's own exact callback, never Web's or a shared-session mount.
  if (mastermindCallbackOf(returnUrl) === MASTERMIND_APEX_CALLBACK)
    return {
      apexCallback: true,
      appName: 'mastermind',
      canonicalReturnUrl: returnUrl,
      kind: 'internal',
      requiresToken: true,
      targetApp: 'mastermind',
    };
  const url = URL.parse(returnUrl);
  if (url?.origin === SHARED_APP_ORIGIN && isWorldsMountPath(url.pathname))
    return resolveWorldsApexTarget(url);

  const mounted = getMountedAppVerifyTokenMatch(returnUrl);

  if (mounted) {
    const nextPath = normalizeAuthRedirectPath(
      mounted.nextUrl,
      mounted.origin,
      '/'
    );
    // Same origin: the shared root session already authenticates the
    // mounted app, so it is returned to directly, with no handoff token.
    return {
      appName: mounted.name,
      canonicalReturnUrl: mountedAppReturnUrl(
        mounted.origin,
        mounted.basePath,
        nextPath
      ),
      kind: 'internal',
      requiresToken: false,
      targetApp: mounted.name,
    };
  }

  try {
    const appDomain = getAppDomainByUrl(returnUrl);

    return appDomain
      ? {
          appName: appDomain.name,
          canonicalReturnUrl: appDomain.canonicalUrl,
          kind: appDomain.kind,
          requiresToken: true,
          targetApp: appDomain.name,
        }
      : undefined;
  } catch {
    return undefined;
  }
}

export async function resolveTargetApp(
  returnUrl: string,
  request: NextRequest
): Promise<ResolvedCrossAppTarget | RegisteredOriginFallback | null> {
  const configuredTarget = mapConfiguredUrlToApp(returnUrl);

  if (configuredTarget !== undefined) {
    return configuredTarget;
  }

  const managedReturnUrl = normalizeManagedTuturuuuReturnUrl(returnUrl, {
    currentHost: request,
  });

  if (managedReturnUrl) {
    return {
      appName: new URL(managedReturnUrl).hostname,
      canonicalReturnUrl: managedReturnUrl,
      kind: 'managed-tuturuuu',
      requiresToken: false,
      targetApp: 'managed-tuturuuu',
    };
  }

  const externalApp = await getExternalAppByReturnUrl(returnUrl);

  if (!externalApp) return null;

  if (
    !matchesRegisteredCallbackPath(returnUrl, externalApp.callbackPaths ?? [])
  ) {
    const url = URL.parse(returnUrl);
    if (!externalApp.enabled || !url || url.username || url.password) {
      return null;
    }

    const origin = externalApp.origins.find((origin) => origin === url.origin);
    if (!origin) return null;

    return {
      appName: externalApp.displayName,
      kind: 'registered-origin',
      origin,
    };
  }

  return {
    appName: externalApp.displayName,
    canonicalReturnUrl: returnUrl,
    kind: 'external',
    requirePkce: externalApp.requirePkce === true,
    requiresToken: true,
    targetApp: externalApp.id,
  };
}

export function buildTokenReturnUrl(target: ResolvedCrossAppTarget) {
  const nextUrl = new URL(target.canonicalReturnUrl);

  if (target.kind === 'internal') {
    const normalizedTargetPath = normalizeAuthRedirectPath(
      `${nextUrl.pathname}${nextUrl.search}`,
      nextUrl.origin,
      '/'
    );
    const verifyUrl = new URL(
      target.verifyTokenPath ?? '/verify-token',
      nextUrl.origin
    );
    verifyUrl.searchParams.set('nextUrl', normalizedTargetPath);

    return verifyUrl;
  }

  return nextUrl;
}
