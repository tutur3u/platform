import { isSupabaseAuthCookieName } from '@tuturuuu/auth/app-session';
import {
  APP_SESSION_COOKIE_NAME,
  APP_SESSION_REFRESH_COOKIE_NAME,
  WEB_APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_REFRESH_COOKIE_NAME,
} from '@tuturuuu/auth/app-session-core';
import type { NextRequest } from 'next/dist/server/web/spec-extension/request';

const APP_CREDENTIAL_COOKIES: ReadonlySet<string> = new Set([
  APP_SESSION_COOKIE_NAME,
  APP_SESSION_REFRESH_COOKIE_NAME,
  WEB_APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_REFRESH_COOKIE_NAME,
]);

/** Errors that refuse a mounted call; any other session failure continues
 * the call without credentials. */
export const MOUNTED_ASSURANCE_ERRORS: ReadonlySet<string> = new Set([
  'MFA required',
  'Account assurance unavailable',
  'App session refresh unavailable',
]);

function isCredentialCookie(rawName: string) {
  let name = rawName;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    // An undecodable name is compared as written.
  }
  const key = name.replace(/\.\d+$/u, '');
  return (
    APP_CREDENTIAL_COOKIES.has(key) ||
    isSupabaseAuthCookieName(name) ||
    isSupabaseAuthCookieName(rawName)
  );
}

/**
 * Removes every provider and app-session credential (each copy of a repeated
 * cookie, whatever its encoding) and `Authorization` from a mounted request
 * that has no verified shared session, so code behind the proxy resolves no
 * user. The request's own headers are rewritten, because continuations rebuild
 * their headers from it. Returns the remaining headers.
 */
export function withoutMountedCredentials(request: NextRequest): Headers {
  request.headers.delete('authorization');
  const kept = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const separator = part.indexOf('=');
      const name = (separator < 0 ? part : part.slice(0, separator)).trim();
      return !isCredentialCookie(name);
    });
  if (kept.length) request.headers.set('cookie', kept.join('; '));
  else request.headers.delete('cookie');
  return new Headers(request.headers);
}
