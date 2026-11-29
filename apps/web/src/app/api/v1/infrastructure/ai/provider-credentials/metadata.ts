import { z } from 'zod';

const id = z.uuid();
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const provider = z.enum([
  'google_ai_studio',
  'google_vertex',
  'openai',
  'anthropic',
]);
const timestamp = z.iso.datetime({ offset: true });
const outcome = z.enum(['success', 'rejected', 'unavailable']);
const slot = z.object({
  provider,
  managed: z.boolean(),
  epoch: count,
  defaultCredentialId: id.nullable(),
});
const summary = z.object({
  id,
  provider,
  displayName: z.string().max(120),
  status: z.enum(['pending', 'active', 'disabled']),
  epoch: count,
  revision: count,
  secretRevision: count,
  isDefault: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
  lastVerifiedAt: timestamp.nullable(),
  rotatedAt: timestamp.nullable(),
});
export const listPage = z.object({
  data: z.array(summary).max(50),
  slots: z.array(slot).max(4),
  nextCursor: id.optional(),
});
const event = z.object({
  id,
  actorUserId: id.nullable(),
  occurredAt: timestamp,
  operation: z.enum([
    'create',
    'rename',
    'rotate',
    'set_default',
    'disable',
    'enable',
    'verify',
  ]),
  outcome,
  providerEpoch: count.nullable(),
  revision: count.nullable(),
});
export function validEventCursor(cursor: string) {
  const [time, before, ...extra] = cursor.split('~');
  return (
    extra.length === 0 &&
    timestamp.safeParse(time).success &&
    id.safeParse(before).success
  );
}
export const auditPage = z.object({
  data: z.array(event).max(50),
  nextCursor: z.string().refine(validEventCursor).optional(),
});
export const mutationResult = z.object({
  revision: count,
  secretRevision: count,
  epoch: count,
  outcome,
  replayed: z.boolean(),
});
