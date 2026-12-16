import 'server-only';
import { createPlayground } from '@tuturuuu/storage-core/playground-service';
import type { PlaygroundLanguage } from '@tuturuuu/types/primitives/playgrounds';
import { AccountServiceError } from '@tuturuuu/utils/account-benefits-server';
import { PlaygroundCreate } from '@tuturuuu/utils/playground-schema';
import { MeetCallAccessError } from '../lib/call-access';
import {
  PLAYGROUND_PROJECT_LIMIT,
  PROGRAMMING_HOST_ACCESS_REQUIRED,
} from '../lib/programming-access-codes';

/**
 * Creates a room playground and names the check that refused it. The input
 * is parsed first, so a 400 from the create can only be the account's
 * playground limit.
 */
export async function createRoomPlayground(
  actorId: string,
  input: { name: string; language: PlaygroundLanguage },
  meetingId: string | undefined,
  options: { empty?: boolean }
): Promise<{ id: string }> {
  const parsed = PlaygroundCreate.parse(input);
  try {
    return await createPlayground(actorId, parsed, meetingId, options);
  } catch (error) {
    if (!(error instanceof AccountServiceError)) throw error;
    if (error.status === 403)
      throw new MeetCallAccessError(
        403,
        'Playground access required',
        PROGRAMMING_HOST_ACCESS_REQUIRED
      );
    if (error.status === 400)
      throw new MeetCallAccessError(
        409,
        'Playground limit reached',
        PLAYGROUND_PROJECT_LIMIT
      );
    throw error;
  }
}
