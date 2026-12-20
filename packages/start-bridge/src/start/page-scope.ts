import { maybeBridgeRequest } from '../core/request-context';

export interface PageScope {
  session: string;
  workspace: string | null;
}

// Runs in the page's request after the app proxy. Only a domain-separated
// digest reaches the browser. This is an equality partition, never an auth
// decision. Rotation may conservatively discard a still-valid shell.
export async function resolvePageScope(
  wsId: string | string[] | undefined
): Promise<PageScope> {
  const context = maybeBridgeRequest();
  const cookies = context?.cookieSource
    .get('cookie')
    ?.split(';')
    .map((entry) => entry.trim())
    .filter((entry) =>
      /^(?:__(?:Host|Secure)-)?(?:sb-[\w-]+-auth-token|tuturuuu_(?:web_)?app_session(?:_refresh)?|tuturuuu_app_signed_out|tuturuuu_ended_sessions)(?:\.\d+)?=/u.test(
        entry
      )
    );
  const authorization = context?.request.headers.get('authorization');
  const input = JSON.stringify(['bridge-page', authorization, cookies]);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input)
  );
  return {
    session: Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join(''),
    workspace: typeof wsId === 'string' ? wsId : null,
  };
}
