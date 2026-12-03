import { settleLiveBilling, type LiveBillingState } from '../live/billing';
import type { LiveEnvironment } from '../live/storage';
import type { AdapterCleanup, RoomVoiceTicket } from './contracts';
import { roomVoiceAdapterRequest, roomVoiceBillingClaims } from './room';

/**
 * Closes the media adapters and credit reservation an ended session still
 * holds. A step that fails stays on `saved` so the next cleanup retries it.
 */
export async function releaseRoomVoiceResources(
  env: LiveEnvironment,
  saved: {
    ticket: RoomVoiceTicket;
    adapters: AdapterCleanup[];
    billing?: LiveBillingState;
  }
) {
  const { ticket } = saved;
  for (const adapter of [...saved.adapters]) {
    try {
      await roomVoiceAdapterRequest(env, ticket, {
        action: 'close',
        voiceId: ticket.id,
        ...adapter,
      });
      saved.adapters = saved.adapters.filter(
        (other) => other.adapterId !== adapter.adapterId
      );
    } catch {}
  }
  if (!saved.billing) return;
  try {
    const settled = await settleLiveBilling(
      env,
      roomVoiceBillingClaims(ticket),
      saved.billing,
      true
    );
    if (settled.closed) saved.billing = undefined;
  } catch {}
}
