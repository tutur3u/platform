import type { MeetRoomFormsEnv } from '../../../packages/realtime/src/meet/room-forms';
import type { MeetSelfOutboxEnv } from '../../../packages/realtime/src/meet/room-self-capture-delivery';
import type { TurnEnv } from './turn-credentials';

export interface MeetRoomEnv
  extends TurnEnv, MeetRoomFormsEnv, MeetSelfOutboxEnv {
  CLOUDFLARE_REALTIME_API_BASE_URL?: string;
  CLOUDFLARE_REALTIME_APP_ID: string;
  CLOUDFLARE_REALTIME_APP_SECRET: string;
  MEET_REALTIME_TOKEN_SECRET: string;
  MEET_EVENT_ROOMS_ENABLED?: string;
  MEET_MIRA_ATTENDEE_ENABLED?: string;
  MEET_ROOM_VOICE_ENABLED?: string;
  MEET_EVENT_ROOMS_POLICY_WEB_ORIGIN?: string;
  MEET_ROOM: DurableObjectNamespace;
  MEET_UPSKII_LIVE_ENABLED?: string;
  MEET_AI_DISABLED?: string;
  MEET_AI_DISABLED_WORKSPACE_IDS?: string;
  MEET_AI_PROTECTED_WORKSPACE_IDS?: string;
  /** Stop fence: `true` or `1` halts provider media cleanup calls, writes and alarms. */
  MEET_MEDIA_CLEANUP_DISABLED?: string;
  /** Stop fence: `true` or `1` halts chat-upload delete calls and their alarms. */
  MEET_CHAT_UPLOAD_CLEANUP_DISABLED?: string;
  /** Meet Worker binding that deletes pending chat-upload objects. */
  MEET_CHAT_UPLOADS?: { fetch(request: Request): Promise<Response> };
  /** Feature flag and stop fence for same-room audio groups (default off). */
  MEET_SAME_ROOM_AUDIO_ENABLED?: string;
  /** Staff-only trial gate for same-room audio groups (default true; exact `"false"` for GA). */
  MEET_SAME_ROOM_AUDIO_STAFF_ONLY?: string;
  /** Live activities switch (default off; exact `"true"` turns it on). */
  MEET_LIVE_ACTIVITIES?: string;
  /** Rooms and meetings live activities are on for; a Worker secret. */
  MEET_LIVE_ACTIVITIES_ROOM_IDS?: string;
}
