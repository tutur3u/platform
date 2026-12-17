import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import {
  MEET_AI_DISABLED_ENV,
  type MeetAiGateEnv,
} from '@tuturuuu/realtime/meet';

export { readStoredMeetAiWorkspaceAcceptance } from '../../live-assistant/server/workspace-acceptance';

export {
  passesMeetAiOperatorControls,
  type MeetAiGateEnv,
} from '@tuturuuu/realtime/meet';

/**
 * The raw Worker env binding, never ambient process.env, or undefined when no
 * Cloudflare context exists. For adapters that own a non-Worker fallback (the
 * apps/web legacy gate) and for reads that report a switch without deciding
 * access; anything that opens Meet AI uses meetAiGateEnv().
 */
export async function meetAiWorkerEnv(): Promise<MeetAiGateEnv> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    return env as unknown as MeetAiGateEnv;
  } catch {
    return undefined;
  }
}

/**
 * The Worker env binding for the Meet AI gate. Without a Cloudflare context
 * the gate fails closed, as if the kill switch were on, so a missing binding
 * can never open Meet AI.
 */
export async function meetAiGateEnv(): Promise<MeetAiGateEnv> {
  return (await meetAiWorkerEnv()) ?? { [MEET_AI_DISABLED_ENV]: 'true' };
}
