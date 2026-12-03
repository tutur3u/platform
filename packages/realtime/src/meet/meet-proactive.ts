import { hasMeetAssistantMention } from './assistant-mentions';

/**
 * Proactive room Mira: an unmentioned chat question is answered straight away
 * when the room allows it. The asker's own device requests the answer, so the
 * asker's room Mira choice, account checks and billing apply unchanged.
 * The room limits below only bound abuse and spend.
 */
export const MEET_PROACTIVE_LIMITS = {
  /** Window for the per-room answer budget. */
  windowMs: 5 * 60_000,
  /** Answers each room may reserve per window. */
  perWindow: 8,
  /** Answers each account may reserve per window. */
  perAccount: 3,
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

/**
 * Checks one proactive reservation against the room switch, the question and
 * the room and account budgets. Returns the next budget state when admitted.
 */
export function admitProactiveMira(
  room: {
    settings?: { miraProactive?: boolean };
    chat?: readonly ProactiveChat[];
    miraProactive?: MeetProactiveState;
  },
  accountId: string,
  messageId: string,
  now: number
):
  | { ok: true; state: MeetProactiveState }
  | { ok: false; error: string; status: number } {
  if (room.settings?.miraProactive === false)
    return { ok: false, error: 'Proactive Mira is off', status: 409 };
  const original = room.chat?.find((message) => message.id === messageId);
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
  return reserveMiraProactiveBudget(room.miraProactive, accountId, now);
}

/** Room and per-account budgets shared by typed and spoken proactive answers. */
export function reserveMiraProactiveBudget(
  previous: MeetProactiveState | undefined,
  accountId: string,
  now: number,
  spokenId?: string
):
  | { ok: true; state: MeetProactiveState }
  | { ok: false; error: string; status: number } {
  const reserved = (previous?.reserved ?? []).filter(
    (entry) => now - entry.at < MEET_PROACTIVE_LIMITS.windowMs
  );
  if (spokenId && reserved.some((entry) => entry.spokenId === spokenId))
    return { ok: false, error: 'Spoken answer already posted', status: 409 };
  if (
    reserved.length >= MEET_PROACTIVE_LIMITS.perWindow ||
    reserved.filter((entry) => entry.accountId === accountId).length >=
      MEET_PROACTIVE_LIMITS.perAccount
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
