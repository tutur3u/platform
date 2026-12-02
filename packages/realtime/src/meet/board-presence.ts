import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { signRealtimePayload, verifyRealtimePayload } from '../core/token';
import { meetBoardKeySchema } from './primitives';

export const BOARD_PRESENCE_AUDIENCE = 'meet-board-presence';

/**
 * The key room presence names a saved board by: an HMAC of the meeting and
 * board ids with the realtime secret. Only the server can derive it, and the
 * Meet API hands it out with the boards a person may list, so nobody else
 * can tell which board a key stands for, even if they know the board's id.
 */
export function boardPresenceKey(
  secret: string,
  meetingId: string,
  boardId: string
) {
  if (!secret.trim()) throw new Error('Board presence keys require a secret');
  return createHmac('sha256', secret.trim())
    .update(`board-presence:${meetingId}:${boardId}`)
    .digest('hex')
    .slice(0, 32);
}

const claimSchema = z.strictObject({
  aud: z.literal(BOARD_PRESENCE_AUDIENCE),
  roomId: z.string().min(1).max(180),
  accountId: z.string().min(1).max(200),
  key: meetBoardKeySchema,
  exp: z.number().int().positive(),
});

export type BoardPresenceClaim = Omit<z.infer<typeof claimSchema>, 'aud'>;

/**
 * Signs that one account joined the board behind `key` in one room. The Meet
 * API issues it with each board ticket; the room accepts a board key only
 * with a claim it verifies for the sender.
 */
export function signBoardPresenceClaim(
  secret: string | undefined,
  claim: BoardPresenceClaim
) {
  return signRealtimePayload(
    claimSchema.parse({ aud: BOARD_PRESENCE_AUDIENCE, ...claim }),
    secret
  );
}

/**
 * The claim's board key and expiry when it is genuine, unexpired and the
 * sender's own. Anonymous guests never name a board.
 */
export function verifyBoardPresenceClaim(
  token: string,
  secret: string | undefined,
  sender: {
    roomId: string;
    accountId?: string;
    guest?: boolean;
    nowSeconds: number;
  }
): { key: string; exp: number } | null {
  if (!secret?.trim() || !sender.accountId || sender.guest) return null;
  const parsed = claimSchema.safeParse(verifyRealtimePayload(token, secret));
  if (!parsed.success) return null;
  const claim = parsed.data;
  if (
    claim.roomId !== sender.roomId ||
    claim.accountId !== sender.accountId ||
    claim.exp <= sender.nowSeconds
  )
    return null;
  return { key: claim.key, exp: claim.exp };
}
