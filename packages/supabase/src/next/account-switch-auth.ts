import {
  combineChunks,
  type CookieOptionsWithName,
  createServerClient,
  stringFromBase64URL,
} from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { Session } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  getSupabaseAuthCookieSession,
  isSupabaseAuthCookieNameForUrls,
  sanitizeSupabaseAuthCookies,
} from './auth-cookie-sanitizer';
import {
  checkEnvVariables,
  getSupabaseAuthCookieUrls,
  getSupabaseCookieOptions,
  type SupabaseCookie,
} from './common';
import {
  ENDED_SESSIONS_COOKIE_NAME,
  endedSessionsCookieOptions,
  readAccessTokenSession,
  readEndedSessions,
  updateEndedSessions,
} from './ended-sessions';
import { resolveRequestUrlFromRequest } from './request-url';
import { sessionUserAgentHeaders } from './session-user-agent';

const outgoingSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_at: z.number().optional(),
  user: z.object({ id: z.string().min(1) }),
});
/** Ending a session needs its access token. The proxy can withhold the other. */
const endingSchema = outgoingSchema.extend({ refresh_token: z.string() });

/**
 * Removes every stored session cookie, each chunk under its own name.
 *
 * `cookieOptions.name` is the storage key. It must stay out of the options,
 * because a cookie store lets `options.name` override the name it is given and
 * would then remove the unchunked cookie once for every chunk.
 *
 * There is one removal per name, in the scope that sign-in writes. A route
 * response keeps only the last `Set-Cookie` of a name, so a second removal in
 * another scope would replace this one. The proxy removes host-only copies.
 */
function authCookieRemovals(
  current: { name: string }[],
  supabaseUrl: string,
  { name: _storageKey, ...attributes }: CookieOptionsWithName
): SupabaseCookie[] {
  const urls = getSupabaseAuthCookieUrls(supabaseUrl);
  return current
    .filter(({ name }) => isSupabaseAuthCookieNameForUrls(name, urls))
    .map(({ name }) => ({
      name,
      value: '',
      options: { ...attributes, maxAge: 0 },
    }));
}

export async function createAccountSwitchAuth(
  request: Request,
  transport: typeof globalThis.fetch = globalThis.fetch
) {
  const { cookies } = await import('next/headers');
  const cookieStore = await cookies();
  const { url, key } = checkEnvVariables({ useSecretKey: false });
  const cookieOptions = getSupabaseCookieOptions(
    url,
    resolveRequestUrlFromRequest(request)
  );
  const initial = cookieStore.getAll();
  const incoming = sanitizeSupabaseAuthCookies(
    initial,
    getSupabaseAuthCookieUrls(url)
  );
  let refreshUsed = false;
  const boundedFetch: typeof globalThis.fetch = async (input, init) => {
    const target = new URL(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    );
    if (
      target.pathname.endsWith('/token') &&
      target.searchParams.get('grant_type') === 'refresh_token'
    ) {
      if (refreshUsed)
        return new Response(
          '{"error":"refresh_denied","error_description":"Session unavailable"}',
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      refreshUsed = true;
    }
    return transport(input, init);
  };
  const global = {
    fetch: boundedFetch,
    headers: sessionUserAgentHeaders(request.headers),
  };
  const detached = createClient(url, key, {
    global,
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  async function readIncoming(schema: typeof endingSchema) {
    // Read the SSR wire format directly: getSession may refresh before admission.
    try {
      const raw = await combineChunks(
        cookieOptions.name ?? '',
        async (name) => incoming.find((c) => c.name === name)?.value ?? null
      );
      if (!raw) return null;
      const parsed = schema.safeParse(
        JSON.parse(
          raw.startsWith('base64-') ? stringFromBase64URL(raw.slice(7)) : raw
        )
      );
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
  return {
    readOutgoing: () => readIncoming(outgoingSchema),
    /**
     * The session to end at the provider. `unreadable` tells a session cookie
     * that cannot be read from a browser that has none.
     */
    async readSessionToEnd() {
      const session = await readIncoming(endingSchema);
      const urls = getSupabaseAuthCookieUrls(url);
      return {
        session,
        unreadable:
          !session &&
          initial.some(
            ({ name, value }) =>
              value && isSupabaseAuthCookieNameForUrls(name, urls)
          ),
      };
    },
    refreshTarget(tokens: { access_token: string; refresh_token: string }) {
      return detached.auth.setSession(tokens);
    },
    async commit(session: Session) {
      const pending = authCookieRemovals(initial, url, cookieOptions);
      const installer = createServerClient(url, key, {
        global,
        cookieOptions,
        cookies: {
          getAll: () => [],
          setAll: (values) => {
            pending.push(...values);
          },
        },
      });
      const { data, error } = await installer.auth.setSession(session);
      if (error || data.session?.user.id !== session.user.id)
        throw new Error('Session unavailable');
      for (const { name, value, options } of pending)
        cookieStore.set(name, value, options);
      const endedSessions = updateEndedSessions(readEndedSessions(initial), {
        active: readAccessTokenSession(data.session.access_token),
        ended: getSupabaseAuthCookieSession(
          initial,
          getSupabaseAuthCookieUrls(url)
        ),
      });
      if (endedSessions !== null)
        cookieStore.set(
          ENDED_SESSIONS_COOKIE_NAME,
          endedSessions,
          endedSessionsCookieOptions(cookieOptions)
        );
    },
  };
}

export async function clearAccountSwitchSession(request: Request) {
  const { cookies } = await import('next/headers');
  const store = await cookies();
  const { url } = checkEnvVariables({ useSecretKey: false });
  const options = getSupabaseCookieOptions(
    url,
    resolveRequestUrlFromRequest(request)
  );
  const initial = store.getAll();
  const endedSessions = updateEndedSessions(readEndedSessions(initial), {
    ended: getSupabaseAuthCookieSession(
      initial,
      getSupabaseAuthCookieUrls(url)
    ),
  });
  if (endedSessions !== null)
    store.set(
      ENDED_SESSIONS_COOKIE_NAME,
      endedSessions,
      endedSessionsCookieOptions(options)
    );
  for (const removal of authCookieRemovals(initial, url, options))
    store.set(removal.name, removal.value, removal.options);
}
