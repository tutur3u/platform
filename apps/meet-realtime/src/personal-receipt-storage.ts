import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet';
import {
  nextPersonalChatReceiptExpiry,
  type PersonalChatReceipts,
  personalChatReceipt,
  personalChatReceiptCommand,
  prunePersonalChatReceipts,
} from '../../../packages/realtime/src/meet/personal-chat-receipts';
import { armRoomAlarm } from './room-maintenance';

const EXPIRY_PREFIX = 'personal-receipt-expiry:';
const EXPIRY_ACTIVE = 'personal-receipt-expiry-active';
const EXPIRY_BATCH_SIZE = 32;
const receiptKey = (accountId: string) => `personal-receipts:${accountId}`;
const expiryKey = (accountId: string, at: number) =>
  `${EXPIRY_PREFIX}${String(at).padStart(16, '0')}:${accountId}`;
const expiryTime = (key: string) =>
  Number(key.slice(EXPIRY_PREFIX.length, EXPIRY_PREFIX.length + 16));

type Receipts = PersonalChatReceipts[string];

async function writeReceiptEntries(
  transaction: DurableObjectTransaction,
  accountId: string,
  previousExpiry: number | undefined,
  receipts: Receipts | undefined
) {
  const nextExpiry = nextPersonalChatReceiptExpiry(
    receipts ? { [accountId]: receipts } : undefined
  );
  if (previousExpiry !== undefined && previousExpiry !== nextExpiry)
    await transaction.delete(expiryKey(accountId, previousExpiry));
  if (nextExpiry === undefined) await transaction.delete(receiptKey(accountId));
  else {
    await transaction.put(receiptKey(accountId), receipts);
    await transaction.put(expiryKey(accountId, nextExpiry), accountId);
  }
  return nextExpiry;
}

/** Remove due private receipt rows and schedule the next bounded sweep. */
export async function prunePersonalReceiptStorage(
  storage: DurableObjectStorage,
  now: number
) {
  if (!(await storage.get(EXPIRY_ACTIVE))) return;
  await storage.transaction(async (transaction) => {
    const indexed = await transaction.list<string>({
      prefix: EXPIRY_PREFIX,
      limit: EXPIRY_BATCH_SIZE,
    });
    for (const [key, accountId] of indexed) {
      if (expiryTime(key) > now) break;
      const own = await transaction.get<Receipts>(receiptKey(accountId));
      const kept = prunePersonalChatReceipts(
        own ? { [accountId]: own } : undefined,
        now
      );
      await writeReceiptEntries(
        transaction,
        accountId,
        expiryTime(key),
        kept?.[accountId]
      );
    }
    const [next] = indexed.size
      ? (await transaction.list({ prefix: EXPIRY_PREFIX, limit: 1 })).keys()
      : [];
    if (next) await armRoomAlarm(transaction, expiryTime(next), now);
    else await transaction.delete(EXPIRY_ACTIVE);
  });
}

/** Keep private retry data out of the snapshot rewritten by room/media events. */
export async function personalReceiptStorage(
  storage: DurableObjectStorage,
  token: MeetRealtimeTokenPayload,
  input: unknown
): Promise<Response | undefined> {
  const parsed = personalChatReceiptCommand.safeParse(input);
  if (!parsed.success) return;
  if (!token.scopes.includes('meet:server'))
    return new Response('Forbidden', { status: 403 });
  const accountId = token.accountId ?? token.userId;
  return storage.transaction(async (transaction) => {
    const own = await transaction.get<Receipts>(receiptKey(accountId));
    const current = own ? { [accountId]: own } : undefined;
    const now = Date.now();
    const result = personalChatReceipt(current, accountId, parsed.data, now);
    const expiry = await writeReceiptEntries(
      transaction,
      accountId,
      nextPersonalChatReceiptExpiry(current),
      result.receipts[accountId]
    );
    if (expiry !== undefined) {
      if (!(await transaction.get(EXPIRY_ACTIVE)))
        await transaction.put(EXPIRY_ACTIVE, true);
      await armRoomAlarm(transaction, expiry, now);
    }
    return Response.json(result.body, {
      status: result.status ?? 200,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  });
}
