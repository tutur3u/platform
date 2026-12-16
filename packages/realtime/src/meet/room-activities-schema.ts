import { z } from 'zod';

/**
 * Room-owned live activities: a host or room admin, or a participant they
 * grant, starts one for everyone. People are invited rather than moved, and
 * every admitted participant may open it until someone runs Close for
 * everyone or the call ends.
 */

/** The `room.settings` feature a room lists while live activities are on. */
export const MEET_LIVE_ACTIVITIES_FEATURE = 'liveActivities';
/** Server switch: on only for the exact string `"true"`. */
export const MEET_LIVE_ACTIVITIES_ENV = 'MEET_LIVE_ACTIVITIES';
/**
 * Comma- or space-separated room ids and meeting ids allowed while the
 * switch is on. An absent or empty list enables no room.
 */
export const MEET_LIVE_ACTIVITIES_ROOMS_ENV = 'MEET_LIVE_ACTIVITIES_ROOM_IDS';
/**
 * The allowlist value that enables every room while the switch is on. It
 * counts only as the whole list; mixed with ids it is ignored.
 */
export const MEET_LIVE_ACTIVITIES_ALL_ROOMS = '*';
/** Most live activities a room keeps at once. */
export const MEET_LIVE_ACTIVITY_LIMIT = 8;
/** Most entries the room allowlist reads. */
export const MEET_LIVE_ACTIVITY_ALLOWLIST_LIMIT = 500;
/** One invite fan-out per sender per interval, the Summon bound. */
export const MEET_LIVE_ACTIVITY_INVITE_INTERVAL_MS = 1000;
/** Starts and closes per sender are spaced by at least this much. */
export const MEET_LIVE_ACTIVITY_CHANGE_INTERVAL_MS = 200;
export const MEET_LIVE_ACTIVITY_MAX_TARGETS = 200;
/** Most participants one activity's start grant lists by id. */
export const MEET_LIVE_ACTIVITY_GRANT_LIMIT = 200;
/** Most activities a call keeps a start grant for. */
export const MEET_LIVE_ACTIVITY_GRANT_KIND_LIMIT = 64;

/** A stage id with the presence and view length limit. */
export const meetLiveActivityIdSchema = z
  .string()
  .regex(/^(?:board|document|programming|tool:[a-z0-9-]{1,40})$/);

export type MeetLiveRoomActivity = {
  /** `tool:<id>`, `board`, `document` or `programming`. */
  id: string;
  /** Participant id of the person who started it. */
  startedBy: string;
  /** Room time it started, epoch ms. */
  startedAt: number;
  /**
   * The saved Tuturuuu Whiteboard board the starter named, for a board
   * activity. Untrusted: the room checks only its shape, and it grants no
   * access. Each viewer opens the board through their own signed board claim.
   */
  boardId?: string;
};

/**
 * Who besides a host or co-host may start one activity, for the rest of this
 * call. Never covers a guest, even with `all`.
 */
export type MeetLiveActivityStartGrant = {
  /** Every admitted signed-in participant. */
  all: boolean;
  /** Participant ids granted one by one. */
  userIds: string[];
};

export const MEET_LIVE_ACTIVITY_NO_GRANT: MeetLiveActivityStartGrant = {
  all: false,
  userIds: [],
};

/** Start grants by activity id; an activity without one grants no one. */
export type MeetLiveActivityStartGrants = Record<
  string,
  MeetLiveActivityStartGrant
>;

const requestId = z.string().trim().min(1).max(120).optional();

export const liveRoomActivityClientMessages = [
  z
    .object({
      type: z.literal('activity.live.start'),
      activityId: meetLiveActivityIdSchema,
      boardId: z.uuid().optional(),
      requestId,
    })
    .strict()
    .refine((message) => !message.boardId || message.activityId === 'board', {
      message: 'boardId needs the board activity',
      path: ['boardId'],
    }),
  z
    .object({
      type: z.literal('activity.live.close'),
      activityId: meetLiveActivityIdSchema,
      requestId,
    })
    .strict(),
  z
    .object({
      type: z.literal('activity.live.invite'),
      activityId: meetLiveActivityIdSchema,
      targets: z
        .union([
          z.literal('everyone'),
          z.array(z.uuid()).min(1).max(MEET_LIVE_ACTIVITY_MAX_TARGETS),
        ])
        .optional(),
      requestId,
    })
    .strict(),
  // Replaces one activity's grant; omitted fields reset it to no one.
  z
    .object({
      type: z.literal('activity.live.grant'),
      activityId: meetLiveActivityIdSchema,
      all: z.boolean().optional(),
      userIds: z.array(z.uuid()).max(MEET_LIVE_ACTIVITY_GRANT_LIMIT).optional(),
      requestId,
    })
    .strict(),
] as const;

export type LiveRoomActivityClientMessage = z.infer<
  (typeof liveRoomActivityClientMessages)[number]
>;

export type LiveRoomActivitiesServerMessage = {
  type: 'room.activities';
  live: MeetLiveRoomActivity[];
  /** Who besides hosts and co-hosts may start each activity. */
  grant: MeetLiveActivityStartGrants;
  /** The room's clock when it sent the list. */
  serverNow: string;
  /** Set on the reply to the sender's start, close, invite or grant. */
  requestId?: string;
};
