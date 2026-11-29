import { z } from 'zod';
import type { ActorLimitBuckets } from './actor-rate-limit';
import { liveActivityRequestIdSchema as requestId } from './live-activities-schema';
import { nextLiveActivityLimit } from './live-activity-rate';
import { canMeetRealtimeRunActivities } from './permissions';
import {
  canManageUpskiiLive,
  upskiiLiveProgressEvent,
  upskiiLiveView,
} from './room-upskii-live';
import type { UpskiiLiveView } from './upskii-live-schema';
import type { MeetRoomCommand, MeetRoomSnapshot } from './room';
import { denied, outcome } from './room-outcome';

/**
 * The one origin Meet opens or shares Upskii links on: the Upskii app, where
 * lesson and assessment links live. Servers may point it at a staging
 * deployment with `resolveUpskiiOrigin`; the room never takes a host from a
 * message.
 */
export const UPSKII_ORIGIN = 'https://app.upskii.com';

/** Accepts an override only when it is a bare `https` origin. */
export function resolveUpskiiOrigin(override?: string | null): string {
  if (!override) return UPSKII_ORIGIN;
  try {
    const url = new URL(override);
    const bare =
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      `${url.origin}/` === url.href;
    return bare ? url.origin : UPSKII_ORIGIN;
  } catch {
    return UPSKII_ORIGIN;
  }
}

/** Control, line-separator and bidirectional-override characters. */
const controlCharacters =
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

const MAX_URL_LENGTH = 2048;

const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function decodeOnce(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Whether a parameter would send the browser to another site if Upskii
 * followed it. Every candidate is resolved the way a browser resolves a link,
 * so backslashes, tabs and other forms the URL parser normalizes count. Query
 * parameters arrive decoded once; one more decode catches double encoding.
 */
function pointsOffOrigin(value: string, origin: string) {
  for (const candidate of new Set([value, decodeOnce(value)])) {
    const trimmed = candidate.trim();
    try {
      // A value that names a scheme is resolved without a base: with one, a
      // same-scheme value such as `https:evil.com` resolves as a relative path.
      const target = hasScheme.test(trimmed)
        ? new URL(trimmed)
        : new URL(trimmed, origin);
      if (target.origin !== origin) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function paramsPointOffOrigin(params: URLSearchParams, origin: string) {
  for (const [key, value] of params)
    if (pointsOffOrigin(key, origin) || pointsOffOrigin(value, origin))
      return true;
  return false;
}

/**
 * Returns the normalized link when it is `https` on exactly `origin`, with no
 * credentials and no query or fragment part (a key, a value or a bare
 * fragment) that resolves to another site; otherwise null. `javascript:`,
 * `data:`, lookalike and punycode hosts, other ports and open redirects
 * through parameters are dropped. Paths are not inspected: Meet relies on
 * Upskii having no path-based redirect.
 */
export function toSafeUpskiiUrl(
  raw: unknown,
  origin: string = UPSKII_ORIGIN
): string | null {
  if (
    typeof raw !== 'string' ||
    !raw ||
    raw.length > MAX_URL_LENGTH ||
    controlCharacters.test(raw)
  )
    return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.origin !== origin) return null;
  if (url.username || url.password) return null;
  if (paramsPointOffOrigin(url.searchParams, origin)) return null;
  const hash = url.hash.slice(1);
  if (
    hash &&
    (pointsOffOrigin(decodeOnce(hash), origin) ||
      paramsPointOffOrigin(new URLSearchParams(hash), origin) ||
      paramsPointOffOrigin(new URLSearchParams(decodeOnce(hash)), origin))
  )
    return null;
  return url.href;
}

const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !controlCharacters.test(value), 'Invalid text');

export const UPSKII_PRESENTATION_KINDS = ['lesson', 'assessment'] as const;
export type UpskiiPresentationKind = (typeof UPSKII_PRESENTATION_KINDS)[number];

/** What a presenter shares: a label and a link, never lesson bodies or answers. */
export const upskiiPresentationItemSchema = z.object({
  kind: z.enum(UPSKII_PRESENTATION_KINDS),
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  title: label(160),
  classTitle: label(120).optional(),
  url: z
    .string()
    .max(MAX_URL_LENGTH)
    .refine((value) => !controlCharacters.test(value), 'Invalid link'),
});
export type UpskiiPresentationItem = z.infer<
  typeof upskiiPresentationItemSchema
>;

export type UpskiiPresentation = {
  item: UpskiiPresentationItem;
  presenterId: string;
  startedAt: string;
  revision: number;
  section?: number;
  instanceId?: string;
};

export const upskiiPresentationKey = (presentation: UpskiiPresentation) =>
  presentation.instanceId ??
  `${presentation.startedAt}:${presentation.revision}:${presentation.item.kind}:${presentation.item.id}`;

export const upskiiPresentationClientMessages = [
  z.object({ type: z.literal('upskii.present.read'), requestId }),
  z.object({
    type: z.literal('upskii.present.set'),
    item: upskiiPresentationItemSchema,
    requestId,
  }),
  z.object({ type: z.literal('upskii.present.clear'), requestId }),
  z.object({
    type: z.literal('upskii.present.navigate'),
    presentationKey: z.string().min(1).max(192),
    section: z.number().int().min(0).max(49),
    requestId,
  }),
] as const;

export type UpskiiPresentationServerMessage = {
  type: 'upskii.presentation';
  presentation: UpskiiPresentation | null;
  live?: UpskiiLiveView;
  serverNow?: number;
  requestId?: string;
};

declare module './room' {
  interface MeetRoomSnapshot {
    upskiiPresentation?: UpskiiPresentation;
    upskiiPresentationLimits?: ActorLimitBuckets;
    upskiiNativeMutationBudget?: ActorLimitBuckets;
  }
}

export const UPSKII_PRESENTATION_ACTIONS_PER_MINUTE = 30;

export function upskiiPresentationEvent(
  state: MeetRoomSnapshot,
  now: number,
  requestId?: string
): UpskiiPresentationServerMessage {
  return {
    type: 'upskii.presentation',
    presentation: state.upskiiPresentation ?? null,
    ...(state.upskiiLive
      ? { live: upskiiLiveView(state.upskiiLive, now), serverNow: now }
      : {}),
    ...(requestId ? { requestId } : {}),
  };
}

/**
 * The presented Upskii item. Anyone admitted may read it; only people who run
 * the room's activities may set or clear it. The link is checked against the
 * pinned origin again here, so a modified client cannot share another site.
 */
export function applyUpskiiPresentation(
  state: MeetRoomSnapshot,
  { message, token, now }: MeetRoomCommand
) {
  if (
    message.type !== 'upskii.present.read' &&
    message.type !== 'upskii.present.set' &&
    message.type !== 'upskii.present.clear' &&
    message.type !== 'upskii.present.navigate'
  )
    return null;
  const { requestId } = message;
  const userId = token.userId;
  const timestamp = Date.parse(now);
  if (
    state.ended ||
    !state.presence[userId] ||
    state.waiting[userId] ||
    (state.budget?.expiresAt !== undefined &&
      timestamp >= state.budget.expiresAt)
  )
    return denied(state, 'awaiting_admission', requestId);
  if (message.type === 'upskii.present.read')
    return outcome(state, {
      reply: [
        upskiiPresentationEvent(state, timestamp, requestId),
        ...(state.upskiiLive &&
        state.upskiiPresentation &&
        canManageUpskiiLive(token)
          ? [
              upskiiLiveProgressEvent(
                upskiiPresentationKey(state.upskiiPresentation),
                state.upskiiLive
              ),
            ]
          : []),
      ],
    });

  if (
    !canMeetRealtimeRunActivities(token) ||
    (state.upskiiLive && !canManageUpskiiLive(token))
  )
    return denied(state, 'permission_denied', requestId);
  const limits = nextLiveActivityLimit(
    state.upskiiPresentationLimits,
    token.accountId ?? userId,
    timestamp,
    UPSKII_PRESENTATION_ACTIONS_PER_MINUTE
  );
  if (!limits) return denied(state, 'upskii_rate_limited', requestId);
  const revision = (state.upskiiPresentation?.revision ?? 0) + 1;

  let presentation: UpskiiPresentation | undefined;
  if (message.type === 'upskii.present.set') {
    const url = toSafeUpskiiUrl(message.item.url);
    if (!url) return denied(state, 'upskii_url_rejected', requestId);
    presentation = {
      item: { ...message.item, url },
      presenterId: userId,
      startedAt: now,
      instanceId: crypto.randomUUID(),
      revision,
    };
  } else if (message.type === 'upskii.present.navigate') {
    const current = state.upskiiPresentation;
    if (
      !current ||
      current.item.kind !== 'lesson' ||
      upskiiPresentationKey(current) !== message.presentationKey
    )
      return denied(state, 'upskii_presentation_changed', requestId);
    presentation = { ...current, section: message.section };
  } else if (!state.upskiiPresentation) {
    return outcome(state, {
      reply: [upskiiPresentationEvent(state, timestamp, requestId)],
    });
  }

  const next = {
    ...state,
    upskiiPresentation: presentation,
    upskiiPresentationLimits: limits,
    upskiiLive: undefined,
  };
  return outcome(next, {
    broadcast: [upskiiPresentationEvent(next, timestamp)],
    reply: requestId
      ? [upskiiPresentationEvent(next, timestamp, requestId)]
      : [],
  });
}
