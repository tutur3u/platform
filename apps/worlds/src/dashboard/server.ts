import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { WORLDS_APEX_ORIGIN } from '../mount.ts';

const reserved = new Set([
  'api',
  'edufest',
  'explore',
  'hive',
  'labs',
  'login',
  'logout',
  'mind',
  'studio',
  'verify-token',
]);
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};

function forbidden() {
  return new Response(null, { status: 403, headers });
}

/** Return null for paths owned by the Worlds router or another Worker handler. */
export function handleWorldsDashboard(
  request: Request
): Promise<Response> | null {
  const { origin, pathname } = new URL(request.url);
  const wsId = /^\/worlds\/([A-Za-z0-9_-]{1,128})\/?$/.exec(pathname)?.[1];
  if (origin !== WORLDS_APEX_ORIGIN || !wsId || reserved.has(wsId)) return null;
  return authorize(request, wsId);
}

async function authorize(request: Request, wsId: string) {
  if (!['GET', 'HEAD'].includes(request.method) || hasAppLogoutFence(request))
    return forbidden();

  const cookie = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) =>
      /^(?:(?:__Secure-|__Host-)?sb-[A-Za-z0-9-]+-auth-token(?:\.\d+)?|__Host-ttr_session)=.+$/.test(
        part
      )
    )
    .join('; ');
  if (!cookie) return forbidden();
  // Web refuses a session that already ended in this browser.
  const ended = /(?:^|;\s*)(tuturuuu_ended_sessions=[^;]*)/u.exec(
    request.headers.get('cookie') ?? ''
  )?.[1];

  try {
    const response = await fetch(
      `${WORLDS_APEX_ORIGIN}/api/v1/workspaces/${wsId}/worlds/dashboard`,
      {
        headers: { cookie: ended ? `${cookie}; ${ended}` : cookie },
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      }
    );
    if (response.status !== 200 || response.redirected) return forbidden();
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== 'object' ||
      !('wsId' in result) ||
      typeof result.wsId !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(result.wsId)
    )
      return forbidden();

    return new Response(null, {
      status: 307,
      headers: { ...headers, Location: `/${result.wsId}/worlds` },
    });
  } catch {
    return forbidden();
  }
}
