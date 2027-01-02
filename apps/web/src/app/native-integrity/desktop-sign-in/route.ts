import { readAttempt } from '@/lib/auth/desktop-sign-in/attempt';
import { type NextRequest, NextResponse } from 'next/server';
import { readBrowserSignIn } from '@/lib/auth/desktop-sign-in/browser-session';
import {
  DESKTOP_SIGN_IN_ORIGIN,
  desktopSignInNotFound,
  PAGE_TTL_SECONDS,
} from '@/lib/auth/desktop-sign-in/config';
import { isDesktopSignInOpen } from '@/lib/auth/desktop-sign-in/offer';
import {
  DESKTOP_PAGE_HEADERS,
  DESKTOP_SIGN_IN_PATH,
} from '@/lib/auth/desktop-sign-in/page-headers';
import {
  loginAddress,
  renderDesktopSignInPage,
} from '@/lib/auth/desktop-sign-in/page';
import { isPageOpen, readPageValues } from '@/lib/auth/desktop-sign-in/request';
import { createPageApproval } from '@/lib/auth/sign-in-handoff';

/**
 * Asks the person before the desktop app gets a session. Issues nothing and
 * signs nobody out by itself: any link can open it.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  if (
    url.origin !== DESKTOP_SIGN_IN_ORIGIN ||
    url.pathname !== DESKTOP_SIGN_IN_PATH ||
    !(await isDesktopSignInOpen())
  ) {
    return desktopSignInNotFound();
  }
  const query = readPageValues(url.searchParams);
  const values =
    query && isPageOpen(request.headers)
      ? await readAttempt(query.attempt)
      : null;
  if (!values) {
    return renderDesktopSignInPage(request, { kind: 'failed' }, null, 400);
  }

  const result = await readBrowserSignIn(request, values.channel);
  if (result.status === 'not-offered')
    return renderDesktopSignInPage(
      request,
      { kind: 'unavailable' },
      values,
      403
    );
  if (result.status === 'signed-out') {
    return NextResponse.redirect(loginAddress(values), {
      headers: DESKTOP_PAGE_HEADERS,
      status: 303,
    });
  }
  if (result.status === 'refused') {
    return renderDesktopSignInPage(request, { kind: 'failed' }, null, 403);
  }
  if (result.status === 'second-factor') {
    const { email } = result;
    return renderDesktopSignInPage(
      request,
      { email, kind: 'second-factor' },
      values
    );
  }

  const action = result.status === 'ready' ? 'continue' : 'again';
  const person = result.status === 'ready' ? result.signIn : result;
  const approval = createPageApproval(
    {
      purpose: 'desktop',
      sessionId: person.sessionId,
      userId: person.userId,
      values: { action, ...values },
    },
    PAGE_TTL_SECONDS
  );
  return renderDesktopSignInPage(
    request,
    action === 'continue'
      ? { approval, email: person.email, kind: action }
      : {
          ...{ approval, email: person.email, kind: action },
          isOtherWay: result.status === 'other-way',
        },
    values
  );
}
