/** Registered external app id of Upskii in the Tuturuuu app registry. */
export const UPSKII_APP_ID = 'upskii';

/** Exchange scope that only lets Upskii create a link for the signed-in user. */
export const UPSKII_LINK_WRITE_SCOPE = 'upskii-link:write';

/** Read-only scopes a link can grant, sorted. */
export const UPSKII_READ_SCOPES = [
  'upskii:assessments:read',
  'upskii:classes:read',
  'upskii:lessons:read',
] as const;

export const UPSKII_MEET_MUTATION_SCOPES = {
  join: 'upskii:meet:join',
  start: 'upskii:meet:start',
  submit: 'upskii:meet:submit',
  approve: 'upskii:meet:approve',
} as const;

/**
 * Live-class Meet consent approved on the link's own sign-in confirmation.
 * It rides only on the one-time link bearer, and only the link route reads
 * it, to record the same grant the standalone permission page writes.
 */
export const UPSKII_LIVE_CLASS_CONSENT_SCOPE =
  'meet:rooms:external-class:write';

export const UPSKII_LINK_SCOPES = [
  ...UPSKII_READ_SCOPES,
  ...Object.values(UPSKII_MEET_MUTATION_SCOPES),
] as const;

export type UpskiiLinkScope = (typeof UPSKII_LINK_SCOPES)[number];

export function isUpskiiMeetMutationScope(scope: string) {
  return (
    Object.values(UPSKII_MEET_MUTATION_SCOPES) as readonly string[]
  ).includes(scope);
}

export type UpskiiReadScope = (typeof UPSKII_READ_SCOPES)[number];

export function isUpskiiReadScope(value: string): value is UpskiiReadScope {
  return (UPSKII_READ_SCOPES as readonly string[]).includes(value);
}

/** Read tokens name their link with this scope prefix. */
export const EXTERNAL_LINK_ID_SCOPE_PREFIX = 'external-link:';

/**
 * A read token for one class's lessons or assessments also names that class
 * with this scope prefix, so a token minted for one class opens no other.
 */
export const UPSKII_CLASS_SCOPE_PREFIX = 'upskii-class:';

/** The shape of a class id Upskii accepts, enforced before a token names it. */
const UPSKII_CLASS_ID_PATTERN = /^[\w-]{1,128}$/u;

export function isUpskiiClassId(value: string) {
  return UPSKII_CLASS_ID_PATTERN.test(value);
}

export const UPSKII_READ_TOKEN_TTL_SECONDS = 60;
