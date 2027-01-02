import { extractIPFromRequest } from '@tuturuuu/utils/abuse-protection/edge';
import { type NextRequest, NextResponse } from 'next/server';
import { POST as signOutBrowser } from '@/legacy-api-routes/auth/logout/route';
import { isPageApproved } from '../sign-in-handoff';
import { readBrowserSignIn } from './browser-session';
import { DESKTOP_SIGN_IN_ORIGIN, logDesktopSignIn } from './config';
import { type DesktopSignInRequest, readAttempt } from './attempt';
import { issueCode, returnAddress } from './code';
import {
  loginAddress,
  pageAddress,
  pageLocale,
  renderDesktopSignInPage,
} from './page';
import { isOwnFormPress, readApproveValues } from './request';
import { isMadeSession, mayApprove, mayPress } from './store';

const REDIRECT_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
};

const redirectTo = (address: string) =>
  NextResponse.redirect(address, { headers: REDIRECT_HEADERS, status: 303 });

function refuse(request: NextRequest, reason: string, status = 403) {
  logDesktopSignIn('approve', reason);
  return renderDesktopSignInPage(request, { kind: 'failed' }, null, status);
}

/** The buttons of the page. Only "Continue" makes a code, and only once. */
export async function approveDesktopSignIn(request: NextRequest) {
  if (!isOwnFormPress(request.headers)) return refuse(request, 'not-our-form');
  try {
    const form = await readApproveValues(request);
    if (!form) return refuse(request, 'invalid-form', 400);
    const { action, attempt } = form;
    if (action === 'cancel') {
      // Before any look at the session, so that it always ends the attempt.
      await readAttempt(attempt, true);
      return renderDesktopSignInPage(request, { kind: 'cancelled' }, null);
    }
    const { approval } = form;
    const values = await readAttempt(attempt);
    if (!values) return refuse(request, 'expired');

    const result = await readBrowserSignIn(request, values.channel);
    if (result.status === 'not-offered') {
      logDesktopSignIn('approve', 'not-offered');
      return renderDesktopSignInPage(
        request,
        { kind: 'unavailable' },
        values,
        403
      );
    }
    if (result.status === 'refused') return refuse(request, 'session');
    if (result.status === 'signed-out') {
      return redirectTo(loginAddress(values));
    }
    const person = result.status === 'ready' ? result.signIn : result;
    const isOwnPage = isPageApproved(approval, {
      purpose: 'desktop',
      sessionId: person.sessionId,
      userId: person.userId,
      values: { action, ...values },
    });
    if (!isOwnPage) return refuse(request, 'page');
    const address = extractIPFromRequest(request.headers);
    if (!(await mayPress(person.userId, address))) {
      return refuse(request, 'limit', 429);
    }

    if (action === 'again') return await signInAgain(request, values);
    if (result.status !== 'ready') {
      // Too old by now, another method, or no second factor: the page says it.
      return redirectTo(
        new URL(pageAddress(values), DESKTOP_SIGN_IN_ORIGIN).href
      );
    }
    if (await isMadeSession(person.userId, person.sessionId, address)) {
      return refuse(request, 'made-by-this-flow');
    }
    if (!(await mayApprove(person.userId)))
      return refuse(request, 'daily-limit', 429);
    const claimed = await readAttempt(attempt, true);
    if (
      !claimed ||
      !isPageApproved(approval, {
        purpose: 'desktop',
        sessionId: person.sessionId,
        userId: person.userId,
        values: { action, ...claimed },
      })
    )
      return refuse(request, 'expired');
    const code = await issueCode(claimed, person, pageLocale(request));
    return renderDesktopSignInPage(
      request,
      { kind: 'return', address: returnAddress(claimed, code) },
      null
    );
  } catch {
    return refuse(request, 'unavailable', 503);
  }
}

/** Ends this browser's session, then opens the login page. */
async function signInAgain(request: NextRequest, values: DesktopSignInRequest) {
  const signedOut = await signOutBrowser(request);
  if (!signedOut.ok) return refuse(request, 'sign-out', 503);
  const response = redirectTo(loginAddress(values));
  for (const cookie of signedOut.headers.getSetCookie()) {
    response.headers.append('Set-Cookie', cookie);
  }
  return response;
}
