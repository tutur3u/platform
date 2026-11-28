import { requestRequiresAiDataConsent } from '@tuturuuu/utils/ai-consent-session';
import {
  AI_DATA_CONSENT_POLICY_VERSION,
  lookupAiDataConsent,
} from '@tuturuuu/utils/ai-data-consent-store';
import { NextResponse } from 'next/server';

/**
 * Mira AI data consent (Apple 5.1.2(i)). Mira sends a person's text, files,
 * voice, camera and screen content to Google Gemini only after that person
 * allowed it. The decision is stored server-side per user
 * (private.user_ai_data_consent) and defaults to "not allowed".
 *
 * Scope: requests from native apps, which authenticate with a bearer token;
 * app sessions (`ttr_app_*`) whose handoff did not come from a browser cookie
 * session (see @tuturuuu/utils/ai-consent-session); and AI temp-auth tokens
 * minted by such a request (the token validator re-checks consent on every
 * use). Browser sessions (cookie auth) are exempt until the web consent
 * surface ships; see apps/docs/platform/chat-safety-and-ai-consent.mdx.
 */
export { AI_DATA_CONSENT_POLICY_VERSION };
export const AI_CONSENT_REQUIRED_CODE = 'ai_consent_required';

/** Whether [request] comes from a native client that must show consent. */
export function requiresAiDataConsent(request: Request) {
  // Supabase bearer tokens come from native apps. App-coordination tokens
  // (ttr_app_*) follow the web scope unless their session is stamped
  // consent-required because its handoff was not minted from a browser
  // cookie session.
  return requestRequiresAiDataConsent(request);
}

/**
 * True only when the user's stored decision is "allowed". A failed lookup is
 * treated as no consent, so an outage never sends data without permission.
 */
export async function hasAiDataConsent(
  userId: string,
  admin?: unknown
): Promise<boolean> {
  return lookupAiDataConsent(userId, admin);
}

const AI_CONSENT_REQUIRED_MESSAGE = {
  en: 'Update the Tuturuuu app and allow Mira to share data with Google Gemini to keep using Mira.',
  vi: 'Hãy cập nhật ứng dụng Tuturuuu và cho phép Mira chia sẻ dữ liệu với Google Gemini để tiếp tục dùng Mira.',
} as const;

/**
 * The refusal for a request without Mira AI data consent. Apps that ask for
 * consent key on `code`; `message` is a readable sentence, in Vietnamese when
 * the request prefers it, for app versions that only show the server text.
 */
export function aiConsentRequiredResponse(request?: Pick<Request, 'headers'>) {
  const prefersVietnamese = /^\s*vi\b/iu.test(
    request?.headers.get('accept-language') ?? ''
  );
  return NextResponse.json(
    {
      code: AI_CONSENT_REQUIRED_CODE,
      message: AI_CONSENT_REQUIRED_MESSAGE[prefersVietnamese ? 'vi' : 'en'],
    },
    { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
  );
}

/**
 * Returns a 403 response when [request] needs consent that [userId] hasn't
 * given, otherwise null.
 */
export async function enforceAiDataConsent(
  request: Request,
  userId: string,
  admin?: unknown
): Promise<NextResponse | null> {
  if (!requiresAiDataConsent(request)) return null;
  if (await hasAiDataConsent(userId, admin)) return null;
  return aiConsentRequiredResponse(request);
}
