import { z } from 'zod';
import {
  isMiraAccountConfirmed,
  MIRA_ACCOUNT_CONFIRMATION_KEY,
} from '../../features/live-assistant/account-confirmation';
import { liveAuthUser, type LiveEnvironment } from '../live/storage';
import type { VoiceSource } from './contracts';

const account = z.object({
  id: z.uuid(),
  app_metadata: z.record(z.string(), z.unknown()).optional(),
});
const authResult = z.union([
  account,
  z.object({ user: account }).transform(({ user }) => user),
]);

export async function confirmedRoomVoiceSources(
  env: LiveEnvironment,
  sources: VoiceSource[]
) {
  if (env.MEET_UX_V2 !== 'true') return sources;
  // A positive result must not survive an account withdrawal in another isolate.
  const confirmed = await Promise.all(
    sources.map(async (source) => {
      if (!source.accountId) return false;
      try {
        const user = authResult.parse(
          await liveAuthUser(env, source.accountId)
        );
        return (
          user.id === source.accountId &&
          isMiraAccountConfirmed(
            user.app_metadata?.[MIRA_ACCOUNT_CONFIRMATION_KEY]
          )
        );
      } catch {
        return false;
      }
    })
  );
  return sources.filter((_, index) => confirmed[index]);
}
