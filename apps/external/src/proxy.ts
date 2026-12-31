import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import type { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { isMountedPath, MOUNT_BASE_PATH, MOUNT_HOST } from './mounted-surface';

/** The app-relative path of a request on the apex, decoded. */
function mountedPath(req: NextRequest) {
  const { basePath, pathname } = req.nextUrl;
  const relative = basePath
    ? pathname
    : pathname === MOUNT_BASE_PATH || pathname.startsWith(`${MOUNT_BASE_PATH}/`)
      ? pathname.slice(MOUNT_BASE_PATH.length) || '/'
      : pathname;
  try {
    return decodeURIComponent(relative);
  } catch {
    return '';
  }
}

export async function proxy(req: NextRequest): Promise<NextResponse> {
  // Client navigations reach pages through a server function, so the mounted
  // allowlist is applied to their target here as well as at the Worker.
  if (req.nextUrl.hostname === MOUNT_HOST && !isMountedPath(mountedPath(req))) {
    return new NextResponse(null, {
      status: 404,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
  if (
    req.nextUrl.pathname.startsWith('/api/storage') &&
    process.env.NODE_ENV !== 'development'
  ) {
    return NextResponse.json(
      { error: 'Storage demo is only available in local development' },
      { status: 403 }
    );
  }
  if (req.nextUrl.pathname.startsWith('/api')) {
    return guardBrowserApiSession(req, () =>
      guardApiProxyRequest(req, { prefixBase: 'proxy:external:api' })
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/api/:path*'],
};
