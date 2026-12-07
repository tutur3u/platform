/**
 * Shareable meeting codes. The encoding lives in `@tuturuuu/utils` so the
 * Calendar app builds the same room links without depending on Meet.
 */
export {
  buildJoinUrl,
  decodeRoomCode,
  encodeRoomCode,
  meetRoomUrl,
} from '@tuturuuu/utils/meet-room-code';
