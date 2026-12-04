import type { MeetRealtimeServerMessage } from './messages';
import type { RoomServiceState } from './room-service';

/** What one room service command does: its state, reply and room events. */
export type RoomServiceResult = {
  state: RoomServiceState;
  body: unknown;
  status?: number;
  retryAfterSeconds?: number;
  /** Delivered to every socket in the room. */
  messages?: MeetRealtimeServerMessage[];
  /** Delivered only to the room's managers. */
  managerMessages?: MeetRealtimeServerMessage[];
  directMessages?: { userId: string; message: MeetRealtimeServerMessage }[];
};
