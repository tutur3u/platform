import 'server-only';

/**
 * Room-synced same-room audio grouping stays off unless the Worker var is the
 * exact string `true`. Both the Meet app Worker and Meet Realtime Worker must
 * set it to `true` to activate coordinated room groups.
 */
export function isMeetSameRoomAudioEnabled() {
  return process.env.MEET_SAME_ROOM_AUDIO_ENABLED === 'true';
}
