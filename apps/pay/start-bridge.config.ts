import { defaultContentSecurityPolicy } from '@tuturuuu/start-bridge/csp';
import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';
import { framablePathRegexes } from '@tuturuuu/utils/framable-paths';
import type { PayEnvironment } from './cloudflare/worker';
const rootHost = import.meta.env?.VITE_PAY_NATIVE_ROOT_HOST;

declare global {
  interface ImportMetaEnv {
    readonly VITE_PAY_NATIVE_ROOT_HOST?: string;
  }
}

const framablePaths = framablePathRegexes();

export default defineBridgeAppConfig<PayEnvironment>({
  csp: defaultContentSecurityPolicy,
  mounts: {
    rootHosts: rootHost ? [rootHost] : [],
    mountHosts: rootHost === 'pay.tuturuuu.com' ? ['tuturuuu.com'] : [],
    basePath: '/pay',
    // On tuturuuu.com/pay the app sees only its locale cookie, the logout
    // fence and an access-token-only Supabase session, and writes only its
    // locale, host-only at `Path=/pay`. Web owns every session cookie.
    isolation: { ownedCookies: ['NEXT_LOCALE'] },
    unknownHost: 'reject',
  },
  wrapResponse(response, { request }) {
    const secured = new Response(response.body, response);
    // Route readback tells this Worker from the Next deployment it replaces.
    secured.headers.set('x-tuturuuu-runtime', 'native');
    secured.headers.set('X-Robots-Tag', 'noindex, nofollow, nosnippet');
    const pathname = new URL(request.url).pathname;
    if (framablePaths.some((pattern) => pattern.test(pathname))) {
      secured.headers.delete('X-Frame-Options');
    } else {
      secured.headers.set('X-Frame-Options', 'DENY');
    }
    secured.headers.set('X-Content-Type-Options', 'nosniff');
    secured.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    const publicRead = request.method === 'GET' || request.method === 'HEAD';
    const asset = pathname.startsWith('/assets/');
    if (
      !(
        publicRead &&
        asset &&
        response.status === 200 &&
        !response.headers.get('content-type')?.includes('text/html')
      )
    ) {
      secured.headers.set('Cache-Control', 'private, no-store');
      secured.headers.append('Vary', 'Cookie, Authorization, Accept-Language');
    }
    return secured;
  },
});
