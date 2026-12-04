import { meetAssistantLanguageSchema } from './assistant-language';
import { hasMeetAssistantMention } from './assistant-mentions';
import {
  effectiveProactiveSettings,
  MEET_PROACTIVE_SERVER_LIMITS,
  type MeetProactiveAnswerOptions,
  type MeetProactiveSettingKey,
  proactiveAnswerOptions,
} from './meet-proactive-settings';

/**
 * Proactive room Mira: an unmentioned chat question is answered straight
 * away, or after the room's wait, when the room allows it. The asker's own
 * device requests the answer, so the asker's room Mira choice, account
 * checks and billing apply unchanged.
 * The room limits below only bound abuse and spend.
 */
export const MEET_PROACTIVE_LIMITS = {
  /** Window for the per-room answer budget. */
  windowMs: 5 * 60_000,
  /** Answers each room may reserve per window, at most. */
  perWindow: MEET_PROACTIVE_SERVER_LIMITS.perWindow,
  /** Answers each account may reserve per window, at most. */
  perAccount: MEET_PROACTIVE_SERVER_LIMITS.perAccount,
  /** A question older than this is no longer answered proactively. */
  maxAgeMs: 2 * 60_000,
} as const;

const EN_STARTERS =
  /^(what|why|how|when|where|who|whom|whose|which|can|could|does|do|did|is|are|was|were|should|would|will|has|have|is there|are there|any idea|anyone know)\b/i;
const VI_MARKERS =
  /(tại sao|vì sao|làm sao|làm thế nào|như thế nào|thế nào|là gì|là sao|bao nhiêu|ở đâu|khi nào|có phải|được không|không ạ|chưa ạ|ai biết|có ai)/i;

/**
 * Whether a chat line reads like a question for the room. Mentions take the
 * explicit @mira path, and very short or very long lines are skipped.
 */
export function isLikelyMeetQuestion(text: string) {
  const body = text.normalize('NFC').normalize('NFKC').trim();
  const length = Array.from(body).length;
  if (length < 8 || length > 600) return false;
  if (/^\/|^```/.test(body)) return false;
  if (hasMeetAssistantMention(body)) return false;
  const words = body.replace(/[?？]+$/, '').trim();
  if (words.split(/\s+/).length < 3) return false;
  return (
    /[?？]\s*$/.test(body) || EN_STARTERS.test(words) || VI_MARKERS.test(words)
  );
}

export type MeetProactiveState = {
  /** Reservations inside the current window: account id and time. */
  reserved: { accountId: string; at: number; spokenId?: string }[];
};

type ProactiveChat = {
  id: string;
  body: string;
  createdAt: string;
  assistant?: boolean;
  notice?: unknown;
  replayed?: boolean;
  accountId?: string;
  userId: string;
};

/** The asker's room token fields the audience setting reads. */
type ProactiveAsker = {
  guest?: boolean;
  role?: string;
  scopes: readonly string[];
};

/** Signed only for a full workspace MEMBER, never a workspace GUEST. */
export const MEET_WORKSPACE_MEMBER_SCOPE = 'meet:workspace-member';

/** Clock difference tolerated between the asker's device and the room. */
const DELAY_SKEW_MS = 1000;

/**
 * Checks one proactive reservation against the room's proactive settings,
 * the question and the room and account budgets. Every limit comes from the
 * room's settings, clamped to the server limits, never from the request.
 * Returns the next budget state and the answer options when admitted.
 *
 * - 409: off, typed questions off, or the asker is outside the audience;
 * - 410: a person replied during the room's wait, so Mira stays quiet;
 * - 425: the room's wait has not passed yet;
 * - 429: a budget is spent.
 */
export function admitProactiveMira(
  room: {
    settings?: Partial<Record<MeetProactiveSettingKey, unknown>>;
    chat?: readonly ProactiveChat[];
    miraProactive?: MeetProactiveState;
  },
  accountId: string,
  messageId: string,
  now: number,
  asker: ProactiveAsker = { guest: true, scopes: [] }
):
  | {
      ok: true;
      state: MeetProactiveState;
      options: MeetProactiveAnswerOptions;
    }
  | { ok: false; error: string; status: number } {
  const settings = effectiveProactiveSettings(room.settings);
  if (!settings.miraProactive || !settings.miraProactiveTyped)
    return { ok: false, error: 'Proactive Mira is off', status: 409 };
  if (
    settings.miraProactiveAudience === 'members' &&
    !isProactiveMember({
      guest: asker.guest,
      role: asker.role,
      workspaceMember: asker.scopes.includes(MEET_WORKSPACE_MEMBER_SCOPE),
    })
  )
    return {
      ok: false,
      error: 'Proactive Mira answers members only',
      status: 409,
    };
  const index = room.chat?.findIndex((message) => message.id === messageId);
  const original = index === undefined ? undefined : room.chat?.[index];
  if (
    !original ||
    original.assistant ||
    original.notice ||
    original.replayed ||
    (original.accountId ?? original.userId) !== accountId ||
    !isLikelyMeetQuestion(original.body)
  )
    return { ok: false, error: 'Question not found', status: 404 };
  const createdAt = Date.parse(original.createdAt);
  if (
    !Number.isFinite(createdAt) ||
    now - createdAt > MEET_PROACTIVE_LIMITS.maxAgeMs
  )
    return { ok: false, error: 'Question is too old', status: 409 };
  const delayMs = settings.miraProactiveDelay * 1000;
  if (delayMs > 0) {
    if (now - createdAt < delayMs - DELAY_SKEW_MS)
      return { ok: false, error: 'Proactive Mira is waiting', status: 425 };
    const replied = room.chat
      ?.slice((index ?? 0) + 1)
      .some(
        (message) =>
          !message.assistant &&
          !message.notice &&
          !message.replayed &&
          (message.accountId ?? message.userId) !== accountId
      );
    if (replied)
      return { ok: false, error: 'A person already replied', status: 410 };
  }
  const budget = reserveMiraProactiveBudget(
    room.miraProactive,
    accountId,
    now,
    undefined,
    {
      room: settings.miraProactiveRoomLimit,
      account: settings.miraProactiveAccountLimit,
    }
  );
  return budget.ok
    ? { ...budget, options: proactiveAnswerOptions(settings) }
    : budget;
}

/**
 * Room and per-account budgets shared by typed and spoken proactive answers.
 * Limits default to the server maxima; a room's own limits can only be lower.
 */
export function reserveMiraProactiveBudget(
  previous: MeetProactiveState | undefined,
  accountId: string,
  now: number,
  spokenId?: string,
  limits: { room: number; account: number } = {
    room: MEET_PROACTIVE_LIMITS.perWindow,
    account: MEET_PROACTIVE_LIMITS.perAccount,
  }
):
  | { ok: true; state: MeetProactiveState }
  | { ok: false; error: string; status: number } {
  const roomLimit = Math.min(limits.room, MEET_PROACTIVE_LIMITS.perWindow);
  const accountLimit = Math.min(
    limits.account,
    MEET_PROACTIVE_LIMITS.perAccount
  );
  const reserved = (previous?.reserved ?? []).filter(
    (entry) => now - entry.at < MEET_PROACTIVE_LIMITS.windowMs
  );
  if (spokenId && reserved.some((entry) => entry.spokenId === spokenId))
    return { ok: false, error: 'Spoken answer already posted', status: 409 };
  if (
    reserved.length >= roomLimit ||
    reserved.filter((entry) => entry.accountId === accountId).length >=
      accountLimit
  )
    return { ok: false, error: 'Proactive Mira limit reached', status: 429 };
  return {
    ok: true,
    state: {
      reserved: [
        ...reserved,
        { accountId, at: now, ...(spokenId ? { spokenId } : {}) },
      ],
    },
  };
}

/**
 * The members audience for typed and spoken questions alike: the host, or a
 * signed-in full workspace member.
 */
export function isProactiveMember(person: {
  guest?: boolean;
  role?: string;
  workspaceMember?: boolean;
}) {
  return (
    !person.guest && (person.role === 'host' || person.workspaceMember === true)
  );
}

/** Reply text Mira returns when she should stay quiet. */
export const MEET_PROACTIVE_SKIP = 'NO_ANSWER';

/** Whether a generated proactive reply is a deliberate skip. */
export function isProactiveSkip(text: string) {
  const trimmed = text.trim();
  return (
    !trimmed ||
    trimmed.replace(/[^A-Z_]/g, '') === MEET_PROACTIVE_SKIP ||
    trimmed.startsWith(MEET_PROACTIVE_SKIP)
  );
}

/**
 * What a room Mira request carries besides the chat: the proactive answer
 * options when the room admitted a proactive turn, and the room language the
 * host set, which Mira replies in.
 */
export function assistantRequestExtras(
  proactive: { options: MeetProactiveAnswerOptions } | false | undefined,
  settings: { assistantLanguage?: unknown } | undefined
) {
  const language = meetAssistantLanguageSchema.safeParse(
    settings?.assistantLanguage
  );
  return {
    ...(proactive ? { proactive: proactive.options } : {}),
    ...(language.success ? { roomLanguage: language.data } : {}),
  };
}
