import 'server-only';
import {
  type MeetingProgramming,
  type ProgrammingAccess,
  type ProgrammingCapabilities,
  readProgrammingAccess,
} from '@tuturuuu/realtime/meet';
import { pushProgrammingRoomAccess } from '@tuturuuu/storage-core/programming-collaboration';
import { z } from 'zod';
import { MeetCallAccessError } from '../lib/call-access';
import { callRoomService, type SignedInMeetCallAccess } from './room-service';

type Access = SignedInMeetCallAccess;

export const PROGRAMMING_EDIT_FORBIDDEN = 'PROGRAMMING_EDIT_FORBIDDEN';
export const PROGRAMMING_RUN_FORBIDDEN = 'PROGRAMMING_RUN_FORBIDDEN';

const NO_CAPABILITIES: ProgrammingCapabilities = {
  admin: false,
  edit: false,
  run: false,
  cursors: false,
  requested: false,
};

export type ProgrammingRoomRead = {
  selection: MeetingProgramming | null;
  access: ProgrammingAccess;
  capabilities: ProgrammingCapabilities;
};

/**
 * The room's selection and what this caller may do with it. A room that
 * predates permissions answers without capabilities; only the host then
 * keeps edit and run, so an older room never widens access.
 */
export async function readProgrammingRoom(
  access: Access
): Promise<ProgrammingRoomRead> {
  const read = await callRoomService<{
    selection: MeetingProgramming | null;
    access?: unknown;
    capabilities?: ProgrammingCapabilities;
  }>(access, { action: 'programming.read' });
  const capabilities =
    read.capabilities ??
    (access.isHost
      ? { admin: true, edit: true, run: true, cursors: true, requested: false }
      : NO_CAPABILITIES);
  return {
    selection: read.selection,
    access: readProgrammingAccess(read.access),
    capabilities: access.isHost
      ? { ...capabilities, admin: true, edit: true, run: true, cursors: true }
      : capabilities,
  };
}

/** The collaboration role a join ticket carries for these capabilities. */
export function programmingRoomRole(
  access: Pick<Access, 'isHost'>,
  capabilities: ProgrammingCapabilities
) {
  if (access.isHost) return 'owner' as const;
  return capabilities.edit ? ('editor' as const) : ('viewer' as const);
}

export function requireProgrammingRun(capabilities: ProgrammingCapabilities) {
  if (!capabilities.run)
    throw new MeetCallAccessError(
      403,
      'A room admin has not allowed you to run code',
      PROGRAMMING_RUN_FORBIDDEN
    );
}

export function requireProgrammingEdit(capabilities: ProgrammingCapabilities) {
  if (!capabilities.edit)
    throw new MeetCallAccessError(
      403,
      'A room admin has not allowed you to edit code',
      PROGRAMMING_EDIT_FORBIDDEN
    );
}

const accessChange = z
  .object({
    key: z.string().min(1).max(128).optional(),
    edit: z.boolean().optional(),
    run: z.boolean().optional(),
    everyoneEdit: z.boolean().optional(),
    everyoneRun: z.boolean().optional(),
    everyoneCursors: z.boolean().optional(),
    takeBack: z.literal(true).optional(),
    revokeSync: z.string().min(1).max(128).optional(),
    request: z
      .object({ key: z.string().min(1).max(128), approve: z.boolean() })
      .strict()
      .optional(),
  })
  .strict();

/**
 * A room admin changes who may edit, run or show cursors. The room applies
 * the rule on its own token; this then pushes revocations to the live code
 * room so they hold before the next ticket refresh.
 */
export async function setMeetingProgrammingAccess(
  access: Access,
  payload: unknown,
  liveRoom?: (
    selection: MeetingProgramming
  ) => Promise<Parameters<typeof pushProgrammingRoomAccess>[0]>
) {
  const change = accessChange.parse(payload);
  const result = await callRoomService<{
    access: unknown;
    revoked?: string[];
  }>(access, { action: 'programming.access.set', ...change });
  const policy = readProgrammingAccess(result.access);
  if (liveRoom) {
    try {
      const { selection } = await readProgrammingRoom(access);
      if (selection)
        await pushProgrammingRoomAccess(await liveRoom(selection), {
          downgrade: (result.revoked ?? []).filter(
            (key) => z.guid().safeParse(key).success
          ),
          viewerCursors: policy.everyoneCursors,
          revision: policy.revision,
        });
    } catch (error) {
      // Ticket expiry (60 seconds) still bounds a revocation the push missed.
      warnPushFailed(error);
    }
  }
  return { access: policy };
}

function warnPushFailed(error: unknown) {
  console.warn('Co-programming access push failed', {
    name: error instanceof Error ? error.name : 'unknown',
  });
}

/**
 * Sends the room's current policy to a newly selected code room without
 * waiting for it. A room that has not been seeded yet refuses it, and its seed
 * ticket carries the same policy, so a failure needs no retry or log.
 */
export function pushCurrentProgrammingAccess(
  scope: Parameters<typeof pushProgrammingRoomAccess>[0],
  policy: ProgrammingAccess
) {
  void Promise.resolve()
    .then(() =>
      pushProgrammingRoomAccess(scope, {
        downgrade: [],
        viewerCursors: policy.everyoneCursors,
        revision: policy.revision,
      })
    )
    .catch(() => undefined);
}

/** The policy a join or seed ticket carries into the code room. */
export function programmingTicketAccess(policy: ProgrammingAccess) {
  return { viewerCursors: policy.everyoneCursors, revision: policy.revision };
}

/** A view-only participant raises or lowers their hand to edit. */
export async function requestMeetingProgrammingEdit(
  access: Access,
  payload: unknown
) {
  const { raise } = z.object({ raise: z.boolean() }).strict().parse(payload);
  const result = await callRoomService<{ access: unknown }>(access, {
    action: 'programming.access.request',
    raise,
    name: access.displayName.slice(0, 100),
  });
  return { access: readProgrammingAccess(result.access) };
}
