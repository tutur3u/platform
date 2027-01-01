import { FIRST_PARTY_HOSTS, LAB_URL } from './config.ts';
import { type OAuthHandoff, prepareOAuthHandoff } from './oauth.ts';

const EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:', 'tel:']);

export type NavigationDecision =
  | { action: 'allow'; url: string }
  | { action: 'oauth'; handoff: OAuthHandoff }
  | { action: 'external'; url: string }
  | { action: 'block'; reason: string };

const BLOCK_CODES = [
  'credentials-in-url',
  'invalid-oauth-provider',
  'invalid-url',
  'oauth-without-pkce',
  'unsupported-protocol',
  'untrusted-opener',
] as const;

/** A fixed code for the log, so no part of an address can ever reach it. */
export function blockCode(reason: string): string {
  return BLOCK_CODES.find((code) => code === reason) ?? 'other';
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** HTTPS on the default port, an exact allowlisted host and no credentials. */
export function isFirstPartyUrl(raw: string): boolean {
  const url = parseUrl(raw);
  return (
    url !== null &&
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    FIRST_PARTY_HOSTS.has(url.hostname)
  );
}

/** What follows the address is never looked at, so a link can't carry orders. */
export function isLabLink(raw: string): boolean {
  if (!isFirstPartyUrl(raw)) return false;
  const { origin, pathname } = new URL(raw);
  return `${origin}${pathname}` === LAB_URL;
}

/** Decides where a top-level navigation or a new-window request belongs. */
export function decideNavigation(raw: string): NavigationDecision {
  if (isFirstPartyUrl(raw)) return { action: 'allow', url: raw };

  const oauth = prepareOAuthHandoff(raw);
  if (oauth.kind === 'handoff')
    return { action: 'oauth', handoff: oauth.handoff };
  if (oauth.kind === 'rejected')
    return { action: 'block', reason: oauth.reason };

  const url = parseUrl(raw);
  if (!url) return { action: 'block', reason: 'invalid-url' };
  // Other schemes (file:, smb:, app handlers) could launch local programs.
  if (!EXTERNAL_PROTOCOLS.has(url.protocol))
    return { action: 'block', reason: 'unsupported-protocol' };
  // `https://tuturuuu.com@evil.example` reads as first-party to a person.
  if (url.username || url.password)
    return { action: 'block', reason: 'credentials-in-url' };
  return { action: 'external', url: url.href };
}

/**
 * Decides a new-window request. Only a first-party frame may move the window or
 * start a sign-in; links to other sites still open in the system browser.
 * Electron does not name the frame that asks. The referrer does, unless the
 * frame hides it; then every frame in the window must be first-party.
 */
export function decideWindowOpen({
  url,
  referrerUrl,
  frameOrigins,
}: {
  url: string;
  referrerUrl: string;
  frameOrigins: readonly string[];
}): NavigationDecision {
  const decision = decideNavigation(url);
  if (decision.action !== 'allow' && decision.action !== 'oauth')
    return decision;
  const trusted = referrerUrl
    ? isFirstPartyUrl(referrerUrl)
    : frameOrigins.length > 0 && frameOrigins.every(isFirstPartyUrl);
  return trusted ? decision : { action: 'block', reason: 'untrusted-opener' };
}

/** The links of our own pages leave the app, also to our website. */
export function leadsOut(url: string): string | null {
  const decision = decideNavigation(url);
  return decision.action === 'external' || decision.action === 'allow'
    ? decision.url
    : null;
}

/** Links in the app's own pages that open in the person's own browser. */
export function isOutsideLink(raw: string): boolean {
  const url = parseUrl(raw);
  return url?.protocol === 'https:' && !url.username && !url.password;
}
