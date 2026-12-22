import { z } from 'zod';
/**
 * Largest encoded state one document may reach. The room, its checkpoint
 * route and the checkpoint database functions all refuse more than this.
 */
export const DOCUMENT_STATE_BYTES = 512 * 1024;
export const DOCUMENT_CHECKPOINT_EVENT = 'document-checkpoint';
export const documentCheckpointSchema = z
  .object({
    status: z.enum(['saved', 'deferred', 'conflict', 'unsaved']),
    version: z.number().int().nonnegative(),
  })
  .strict();
export type DocumentCheckpointStatus = z.infer<
  typeof documentCheckpointSchema
>['status'];
