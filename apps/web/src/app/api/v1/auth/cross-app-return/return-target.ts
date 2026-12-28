import {
  MASTERMIND_APEX_CALLBACK,
  mastermindCallbackOf,
} from '@tuturuuu/auth/app-redeem-proof';
import { normalizeAuthRedirectPath } from '@tuturuuu/auth/proxy';
import { resolveWorldsApexTarget } from '@/lib/auth/worlds-return';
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

export function decodeReturnUrl(returnUrl: string) {
  // Decode only an encoded outer URL to preserve nested query separators.
  if (!/^https?%3a/i.test(returnUrl)) return returnUrl;
  try {
    return decodeURIComponent(returnUrl);
  } catch {
    return returnUrl;
  }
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
  const worlds = resolveWorldsApexTarget(URL.parse(returnUrl));
  if (worlds !== undefined) return worlds;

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
