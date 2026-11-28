import { mfaProofFromVerifiedClaims } from '@tuturuuu/utils/required-mfa-policy';
import { generateAssuredCrossAppToken } from '@tuturuuu/auth/cross-app/server';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { type NextRequest, NextResponse } from 'next/server';
import {
  CLI_LOGIN_PAGE_SECURITY_HEADERS,
  CLI_LOGIN_START_PATH,
} from '@/lib/auth/cli-login-page-headers';

function isLoopbackCallback(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
      url.pathname === '/callback' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function firstHeaderValue(value: string | null) {
  return value
    ?.split(',')
    .map((entry) => entry.trim())
    .find(Boolean);
}

function normalizeOrigin(value: string | undefined | null) {
  if (!value?.trim()) {
    return null;
  }

  const [firstValue] = value
    .split(/[,\n]/u)
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (!firstValue) {
    return null;
  }

  const normalized = /^[a-z][a-z0-9+.-]*:\/\//iu.test(firstValue)
    ? firstValue
    : `https://${firstValue}`;

  try {
    const url = new URL(normalized);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }

    return url.origin;
  } catch {
    return null;
  }
}

function isWildcardOrigin(origin: string) {
  try {
    const { hostname } = new URL(origin);
    return hostname === '0.0.0.0' || hostname === '::' || hostname === '[::]';
  } catch {
    return true;
  }
}

function resolveConfiguredAppOrigin() {
  const origin =
    normalizeOrigin(process.env.WEB_APP_URL) ||
    normalizeOrigin(process.env.NEXT_PUBLIC_WEB_APP_URL) ||
    normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL) ||
    normalizeOrigin(process.env.COOLIFY_URL) ||
    normalizeOrigin(process.env.COOLIFY_FQDN);

  return origin && !isWildcardOrigin(origin) ? origin : null;
}

function resolveForwardedOrigin(request: NextRequest) {
  const forwardedHost = firstHeaderValue(
    request.headers.get('x-forwarded-host')
  );
  if (!forwardedHost) {
    return null;
  }

  const forwardedProto = firstHeaderValue(
    request.headers.get('x-forwarded-proto')
  );
  const protocol =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : 'https';
  const origin = normalizeOrigin(`${protocol}://${forwardedHost}`);

  return origin && !isWildcardOrigin(origin) ? origin : null;
}

function resolveLoginOrigin(request: NextRequest) {
  const requestOrigin = request.nextUrl.origin;
  if (!isWildcardOrigin(requestOrigin)) {
    return requestOrigin;
  }

  const configuredOrigin = resolveConfiguredAppOrigin();
  if (configuredOrigin) {
    return configuredOrigin;
  }

  const forwardedOrigin = resolveForwardedOrigin(request);
  if (forwardedOrigin) {
    return forwardedOrigin;
  }

  return 'https://tuturuuu.com';
}

function resolvePublicRequestUrl(request: NextRequest, origin: string) {
  return new URL(
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
    origin
  ).toString();
}

function redirectToLogin(request: NextRequest) {
  const origin = resolveLoginOrigin(request);
  const loginUrl = new URL('/login', origin);
  loginUrl.searchParams.set(
    'returnUrl',
    resolvePublicRequestUrl(request, origin)
  );
  return NextResponse.redirect(loginUrl);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

// Only a top-level browser navigation may receive the CLI token. Same-origin
// script cannot fake Fetch Metadata, so fetch and iframe loads are refused.
// Requests without Fetch Metadata are refused too: the CLI only ever opens
// this URL in a browser, and every current browser sends it.
function isTopLevelNavigation(request: NextRequest) {
  return (
    request.headers.get('sec-fetch-mode') === 'navigate' &&
    request.headers.get('sec-fetch-dest') === 'document'
  );
}

const COPY_PAGE_SECURITY_HEADERS = Object.fromEntries(
  CLI_LOGIN_PAGE_SECURITY_HEADERS.map(({ key, value }) => [key, value])
);

function redirectToCallback(
  redirectUri: string,
  state: string,
  payload: Record<string, string>
) {
  const callback = new URL(redirectUri);
  callback.searchParams.set('state', state);
  for (const [key, value] of Object.entries(payload)) {
    callback.searchParams.set(key, value);
  }
  return NextResponse.redirect(callback, {
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

function renderCopyTokenPage(token: string, email: string | null) {
  const safeToken = escapeHtml(token);
  const safeEmail = email ? escapeHtml(email) : null;

  return new NextResponse(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tuturuuu CLI login</title>
    <style>
      :root {
        color-scheme: light dark;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }

      body {
        align-items: center;
        background: Canvas;
        color: CanvasText;
        display: grid;
        margin: 0;
        min-height: 100vh;
        padding: 24px;
      }

      main {
        margin: 0 auto;
        max-width: 720px;
        width: min(100%, 720px);
      }

      h1 {
        font-size: 28px;
        line-height: 1.15;
        margin: 0 0 12px;
      }

      p {
        color: color-mix(in srgb, CanvasText 72%, Canvas);
        line-height: 1.6;
        margin: 0 0 18px;
      }

      code {
        background: color-mix(in srgb, CanvasText 8%, Canvas);
        border: 1px solid color-mix(in srgb, CanvasText 14%, Canvas);
        border-radius: 8px;
        display: block;
        font: 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        overflow-wrap: anywhere;
        padding: 16px;
        user-select: all;
      }

      .meta {
        font-size: 14px;
        margin-top: 18px;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>Finish Tuturuuu CLI login</h1>
      <p>Copy this token, return to your terminal, and paste it at the prompt.</p>
      <code>${safeToken}</code>
      ${
        safeEmail
          ? `<p class="meta">Signed in as <strong>${safeEmail}</strong>.</p>`
          : ''
      }
    </main>
  </body>
</html>`,
    {
      headers: {
        ...COPY_PAGE_SECURITY_HEADERS,
        'Cache-Control': 'no-store',
        'Content-Type': 'text/html; charset=utf-8',
      },
    }
  );
}

export async function GET(request: NextRequest) {
  // next.config.ts header rules match the raw pathname, but production Next
  // also serves this handler for percent-encoded spellings (e.g. /%73tart),
  // which would arrive without the sandbox CSP. Serve only the canonical path.
  if (new URL(request.url).pathname !== CLI_LOGIN_START_PATH) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const state = request.nextUrl.searchParams.get('state')?.trim();
  if (!state) {
    return NextResponse.json({ error: 'Missing state' }, { status: 400 });
  }

  if (!isTopLevelNavigation(request)) {
    return NextResponse.json(
      {
        code: 'CLI_LOGIN_NAVIGATION_REQUIRED',
        error: 'Open this link directly in a current browser',
      },
      { headers: { 'Cache-Control': 'no-store' }, status: 403 }
    );
  }

  const supabase = await createClient();
  const { user, authError } = await resolveAuthenticatedSessionUser(supabase);

  if (authError || !user) {
    return redirectToLogin(request);
  }

  const copyMode = request.nextUrl.searchParams.get('mode') === 'copy';
  const redirectUri = request.nextUrl.searchParams.get('redirect_uri');
  if (!copyMode && (!redirectUri || !isLoopbackCallback(redirectUri))) {
    return NextResponse.json(
      { error: 'Invalid CLI callback URL' },
      { status: 400 }
    );
  }

  const params = request.nextUrl.searchParams;
  const codeChallenge = params.get('code_challenge');
  if (codeChallenge !== null && !/^[A-Za-z0-9_-]{43}$/u.test(codeChallenge)) {
    return NextResponse.json(
      { error: 'Invalid code challenge' },
      { status: 400 }
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const after = params.get('mfa_after');
  const minimumMfaTime = after === null ? undefined : Number(after);
  const force = params.get('fresh_mfa') === '1';
  const claims = await supabase.auth.getClaims();
  if (claims.error || claims.data?.claims?.sub !== user.id) {
    return NextResponse.json(
      { error: 'Sign in again to continue CLI login' },
      { status: 401 }
    );
  }
  const proof = mfaProofFromVerifiedClaims(claims.data.claims, now);
  if (
    minimumMfaTime !== undefined &&
    (!Number.isSafeInteger(minimumMfaTime) ||
      minimumMfaTime > now ||
      now - minimumMfaTime > 300 ||
      !proof ||
      proof.verifiedAt < minimumMfaTime)
  ) {
    if (!copyMode && redirectUri && codeChallenge) {
      return redirectToCallback(redirectUri, state, { error: 'MFA_REQUIRED' });
    }
    return NextResponse.json(
      { error: 'Fresh MFA verification did not complete. Restart CLI login.' },
      { status: 403 }
    );
  }
  if (force || (proof && now - proof.verifiedAt > 600)) {
    const factors = await supabase.auth.mfa.listFactors();
    if (factors.error) {
      return NextResponse.json(
        { error: 'Could not load MFA factors' },
        { status: 503 }
      );
    }
    if (!factors.data.totp.some((factor) => factor.status === 'verified')) {
      if (!copyMode && redirectUri && codeChallenge) {
        return redirectToCallback(redirectUri, state, {
          error: 'MFA_FACTOR_REQUIRED',
        });
      }
      return NextResponse.json(
        {
          error:
            'Enroll an authenticator app in account settings, then restart CLI login.',
        },
        { status: 403 }
      );
    }
    const resume = new URL(
      request.nextUrl.pathname + request.nextUrl.search,
      resolveLoginOrigin(request)
    );
    resume.searchParams.delete('fresh_mfa');
    resume.searchParams.set('mfa_after', String(now));
    const login = new URL('/login', resume.origin);
    login.searchParams.set('mfa', 'fresh-totp');
    login.searchParams.set('nextUrl', resume.pathname + resume.search);
    return NextResponse.redirect(login, {
      headers: {
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  }

  const token = await generateAssuredCrossAppToken(
    request,
    supabase,
    'platform',
    'cli',
    300,
    { codeChallenge: codeChallenge ?? undefined, minimumMfaTime }
  );
  if (!token) {
    return NextResponse.json(
      { error: 'Failed to generate CLI token' },
      { status: 500 }
    );
  }

  const email = user.email ?? null;

  if (copyMode || !redirectUri) {
    return renderCopyTokenPage(token, email);
  }

  return redirectToCallback(redirectUri, state, {
    token,
    ...(email && !codeChallenge ? { email } : {}),
  });
}
