import { z } from 'zod';

const authVerdict = z.enum(['pass', 'fail', 'none']);

/**
 * Ingest-side validation of the sender authentication the Email Routing Worker
 * attaches. A missing or malformed value counts as unauthenticated instead of
 * rejecting the event, so it can never block delivery.
 */
export const optionalSenderAuthField = z
  .strictObject({
    dkim: authVerdict,
    dmarc: authVerdict,
    fromAligned: z.boolean(),
    spf: authVerdict,
  })
  .optional()
  .catch(undefined);
