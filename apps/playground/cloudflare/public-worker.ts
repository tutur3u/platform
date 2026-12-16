/// <reference types="@vitejs/plugin-rsc/types" />
import {
  type AbuseGuardBinding,
  createAbuseGuardClient,
  createBindingGuardTransport,
} from '@tuturuuu/utils/abuse-guard/client';
import { isStrongGuardSecret } from '@tuturuuu/utils/abuse-guard/crypto';
import { ABUSE_GUARD_DEFAULT_TIMEOUT_MS } from '@tuturuuu/utils/abuse-guard/select';
import { guardSourceBucket } from '@tuturuuu/utils/abuse-guard/source';
import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';
import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { withHstsResponsePolicy } from '@tuturuuu/start-bridge/response-policy';
import type { PlaygroundEnvironment } from './worker';
import bridge from './worker';
import {
  isPlaygroundDocument,
  publicBoundary,
  setDefaultBuiltAt,
} from './public-boundary.mjs';

setDefaultBuiltAt(getPlatformReleaseInfo('playground').builtAt);

interface PublicEnvironment extends PlaygroundEnvironment {
  PLATFORM_BUILD_COMMIT_HASH: string;
  PLATFORM_BUILD_BUILT_AT?: string;
  ABUSE_GUARD?: AbuseGuardBinding;
  ABUSE_GUARD_KEY_PEPPER?: string;
}
interface Context {
  waitUntil(work: Promise<unknown>): void;
}

const STAFF_GUARD_DEADLINE_MS = ABUSE_GUARD_DEFAULT_TIMEOUT_MS;
const STAFF_CHECK_DEADLINE_MS = 1500;
const STAFF_CHECK_MAX_REQUESTS = 4;
type StaffModule = typeof import('../src/lib/staff-access');

function deny(status: number) {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow, nosnippet',
    },
  });
}

async function staffOnly(request: Request, env: PublicEnvironment) {
  if (
    hasAppLogoutFence(request) ||
    (!request.headers.has('cookie') && !request.headers.has('authorization'))
  )
    return deny(401);

  const pepper = env.ABUSE_GUARD_KEY_PEPPER;
  if (!env.ABUSE_GUARD || !pepper || !isStrongGuardSecret(pepper))
    return deny(503);
  try {
    const staff = (await import.meta.viteRsc.loadModule(
      'rsc',
      'staff-access'
    )) as StaffModule;
    const guard = createAbuseGuardClient({
      family: 'proxy',
      pepper,
      transport: createBindingGuardTransport(
        env.ABUSE_GUARD,
        STAFF_GUARD_DEADLINE_MS
      ),
    });
    // A verified app session spends its own budget; anything else (any
    // cookie, any bearer) spends its client address's. No shared bucket, so
    // unverified traffic cannot lock staff out.
    const subject = staff.verifiedAppSessionSubject(request);
    const window = {
      key: 'requests',
      windowMs: 60_000,
      algo: 'sliding' as const,
    };
    const admission = await guard.hitWindows([
      subject
        ? {
            partition: 'playground:staff:user:' + subject,
            windows: [{ ...window, limit: 120 }],
          }
        : {
            partition:
              'playground:staff:' +
              guardSourceBucket(request.headers.get('CF-Connecting-IP')),
            windows: [{ ...window, limit: 20 }],
          },
    ]);
    if (!admission.ok) return deny(429);

    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(STAFF_CHECK_DEADLINE_MS),
    ]);
    let remaining = STAFF_CHECK_MAX_REQUESTS;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      signal.throwIfAborted();
      if (remaining-- <= 0)
        throw new Error('Playground staff read budget exhausted');
      const response = await globalThis.fetch(input, {
        ...init,
        redirect: 'manual',
        signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
      });
      if (response.status >= 300 && response.status < 400)
        throw new Error('Playground staff reads cannot follow redirects');
      return response;
    };
    signal.throwIfAborted();
    const result = await staff.getPlaygroundAccess(request, fetch);
    return signal.aborted ? deny(503) : result.ok ? null : deny(result.status);
  } catch {
    return deny(503);
  }
}

// HSTS wraps the public entry too, so boundary refusals carry it as well.
export default {
  fetch: withHstsResponsePolicy(
    async (request: Request, env: PublicEnvironment, ctx: Context) => {
      const refused = publicBoundary(request, env);
      if (refused) return refused;
      if (isPlaygroundDocument(request)) {
        const denied = await staffOnly(request, env);
        if (denied) return denied;
      }
      const headers = new Headers(request.headers);
      headers.delete('cookie');
      headers.delete('authorization');
      const response = await bridge.fetch(
        new Request(request, { headers }),
        env,
        ctx
      );
      const result = new Response(response.body, response);
      result.headers.delete('set-cookie');
      result.headers.set('Cache-Control', 'private, no-store');
      if (result.headers.get('Content-Type')?.includes('text/html')) {
        const url = new URL(request.url);
        const base = url.hostname === 'tuturuuu.com' ? '/playground' : '';
        result.headers.append(
          'Content-Security-Policy',
          `connect-src ${url.origin}${base}/api/build-info`
        );
      }
      return result;
    }
  ),
};
