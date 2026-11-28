import { z } from 'zod';

export const UPSKII_QA_PROOF_SCOPE = 'qa.live-class.proof';
export const UPSKII_QA_PROOF_PATH =
  '/api/upskii/integrations/tuturuuu/qa-live-class-proof';

export const qaProofUuid = z.uuid().transform((value) => value.toLowerCase());

export const qaProofTupleSchema = z.strictObject({
  operationId: qaProofUuid,
  classId: qaProofUuid,
  tuturuuuUserId: qaProofUuid,
  upskiiUserId: qaProofUuid,
  linkId: qaProofUuid,
});

export type QaProofTuple = z.infer<typeof qaProofTupleSchema>;

const qaProofResponseSchema = qaProofTupleSchema.extend({
  expiresAt: z.iso.datetime(),
});

export function validateUpskiiQaProof(
  response: unknown,
  expected: QaProofTuple,
  hostExpiresAt: number,
  now: number
): number | null {
  const parsed = qaProofResponseSchema.safeParse(response);
  if (!parsed.success) return null;
  const { expiresAt, ...tuple } = parsed.data;
  if (
    tuple.operationId !== expected.operationId ||
    tuple.classId !== expected.classId ||
    tuple.tuturuuuUserId !== expected.tuturuuuUserId ||
    tuple.upskiiUserId !== expected.upskiiUserId ||
    tuple.linkId !== expected.linkId
  )
    return null;

  const expiry = Math.min(Date.parse(expiresAt), hostExpiresAt);
  return Number.isFinite(expiry) && expiry > now ? expiry : null;
}
