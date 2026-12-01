import { mailAdminRequest } from '@tuturuuu/internal-api/mail-admin';
import { readRequestContentBody } from '@tuturuuu/utils/request-content-body';
import {
  platformAdminResponse as json,
  withPlatformAdmin,
} from '@/lib/platform-admin-api';
import { executeMailAdminOperation } from './operation';

const maxPayloadSize = 2048;

export const POST = withPlatformAdmin(
  async (request, actorId) => {
    if (
      request.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase() !== 'application/json'
    )
      return json({ error: 'invalid_input' }, 400);
    const body = await readRequestContentBody(request, maxPayloadSize);
    if (body?.kind === 'oversize')
      return json({ error: 'payload_too_large' }, 413);
    const input = mailAdminRequest.safeParse(body?.value);
    if (!input.success) return json({ error: 'invalid_input' }, 400);

    const result = await executeMailAdminOperation(actorId, input.data);
    console.info('Mail admin operation', {
      actorId,
      operation: input.data.operation,
      ...(input.data.operation === 'grant'
        ? { apply: input.data.apply, ensureOwner: input.data.ensureOwner }
        : {}),
      ...('memberId' in result.body
        ? {
            mailboxId: result.body.mailboxId,
            memberId: result.body.memberId,
            outcome: result.body.outcome,
          }
        : {}),
      status: result.status,
    });
    return json(result.body, result.status);
  },
  { operation: 'mail_admin', permission: 'admin', maxPayloadSize }
);
