import 'server-only';
import {
  boardRoleFor,
  checkBoardOpen,
} from '@tuturuuu/realtime/meet/board-sync-access';
import {
  boardPresenceKey,
  signBoardPresenceClaim,
} from '@tuturuuu/realtime/meet/board-presence';
import { boardActorId } from '@tuturuuu/realtime/meet/board-sync-actor';
import {
  BOARD_TICKET_AUDIENCE,
  type BoardGuestAccess,
  type BoardTicket,
  boardGuestAccessSchema,
  boardSocketBudget,
  boardTicketSchema,
} from '@tuturuuu/realtime/meet/board-sync-schema';
import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  AccountServiceError,
  accountPrivateRpc,
} from '@tuturuuu/utils/account-benefits-server';
import { z } from 'zod';
import { MeetCallAccessError } from '../lib/call-access';
import { checkMeetGuestWhiteboardLimit } from '../lib/guest-whiteboard-limit';
import {
  readSeriesActivityInstancesSafe,
  syncSeriesActivityInstanceSafe,
} from './activity-instances';
import { channelEndpoint } from './documents';
import {
  isMeetGuestWhiteboardDrawEnabled,
  isMeetGuestWhiteboardEnabled,
} from './guest-whiteboard';
import { meetGuestWhiteboardLimiter } from './guest-whiteboard-limiter';
import { callRoomService, type MeetCallRouteAccess } from './room-service';

type Access = MeetCallRouteAccess;
type Row = Record<string, any>;
// Derived from the call site: ReturnType of the generic createAdminClient
// resolves its Database parameter to unknown.
type Admin = Awaited<ReturnType<typeof adminDb>>;
type LinkRow = {
  whiteboard_id: string;
  ws_id: string;
  guest_access: BoardGuestAccess;
};

const boardId = z.uuid();
const guestAccess = boardGuestAccessSchema;

/** Browser commands. Identity, workspace and role never come from the body. */
export const whiteboardActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('join'), boardId }),
  z.strictObject({
    action: z.literal('ensure'),
    title: z.string().trim().min(1).max(120).optional(),
    guestAccess: guestAccess.optional(),
  }),
  z.strictObject({
    action: z.literal('link'),
    boardId,
    guestAccess: guestAccess.optional(),
  }),
  z.strictObject({
    action: z.literal('create'),
    title: z.string().trim().min(1).max(120),
    guestAccess: guestAccess.optional(),
  }),
  z.strictObject({ action: z.literal('unlink'), boardId }),
  z.strictObject({
    action: z.literal('guest-access'),
    boardId,
    guestAccess,
  }),
]);
export type WhiteboardAction = z.infer<typeof whiteboardActionSchema>;

const isGuest = (access: Access) => 'guest' in access && access.guest === true;

/** The room proves lifecycle and admission before any board is shown. */
const proveAdmission = (access: Access) =>
  callRoomService(access, { action: 'programming.read' });

/**
 * Board reads for anyone outside the workspace (anonymous guests and
 * signed-in non-members) need the guest whiteboard switch, stay within the
 * person's per-meeting call budget, and need a live connection to the room:
 * the room's `board.access` action refuses someone who left, was removed, is
 * still waiting, whose connection dropped or who was only remembered as
 * approved. Their tickets last a minute and are renewed through this check.
 * Workspace members keep the room's admission read.
 */
async function proveBoardAdmission(access: Access) {
  if (!isGuest(access) && access.canReadWorkspace)
    return proveAdmission(access);
  if (!isMeetGuestWhiteboardEnabled())
    throw new MeetCallAccessError(403, 'Whiteboard access denied');
  const limit = await checkMeetGuestWhiteboardLimit(
    { meetingId: access.meeting.id, guestId: access.user.id },
    await meetGuestWhiteboardLimiter()
  );
  if (!limit.ok)
    throw new MeetCallAccessError(
      429,
      'Too many whiteboard requests',
      'MEET_GUEST_WHITEBOARD_RATE_LIMITED',
      limit.retryAfterSeconds
    );
  return callRoomService(access, { action: 'board.access' });
}

function whiteboardEndpoint() {
  const url = channelEndpoint();
  url.pathname = '/whiteboard';
  return url;
}

async function adminDb() {
  return createAdminClient({ noCookie: true });
}

async function readLinks(db: Admin, meetingId: string): Promise<LinkRow[]> {
  const { data, error } = await (db as unknown as { schema(n: string): any })
    .schema('private')
    .from('meet_whiteboards')
    .select('whiteboard_id, ws_id, guest_access')
    .eq('meeting_id', meetingId);
  if (error) throw new MeetCallAccessError(503, 'Whiteboards are unavailable');
  return (data ?? []) as LinkRow[];
}

async function readBoards(db: Admin, wsId: string, ids: string[]) {
  if (ids.length === 0) return [] as Row[];
  const { data, error } = await db
    .from('workspace_whiteboards')
    .select('id, title, archived_at, updated_at')
    .eq('ws_id', wsId)
    .in('id', ids);
  if (error) throw new MeetCallAccessError(503, 'Whiteboards are unavailable');
  return (data ?? []) as Row[];
}

/** Hosts and workspace admins who are live workspace members manage links. */
async function canManage(access: Access, db: Admin) {
  if (isGuest(access) || !access.canReadWorkspace) return false;
  if (access.isHost) return true;
  const { data, error } = await db.rpc('has_workspace_permission', {
    p_permission: 'admin',
    p_user_id: access.user.id,
    p_ws_id: access.meeting.ws_id,
  });
  if (error) throw new MeetCallAccessError(503, 'Permission unavailable');
  return data === true;
}

/**
 * People outside the workspace stay view-only while guest drawing is held,
 * even on a board whose guest access is `draw`.
 */
const roleOf = (access: Access, level: BoardGuestAccess) =>
  boardRoleFor(
    isGuest(access)
      ? { kind: 'guest' }
      : { kind: 'member', workspaceMember: access.canReadWorkspace },
    level,
    { guestDraw: isMeetGuestWhiteboardDrawEnabled() }
  );

/**
 * The boards a meeting linked, for its recap after the room ends. Like the
 * recap's document link it answers only current workspace MEMBERs, the
 * people the workspace's board pages admit, and needs no room connection, so
 * it works once the room has closed. Everyone else is refused; guests and
 * outside attendees keep only the live, connection-bound board tickets.
 */
export async function listEndedMeetingWhiteboards(access: Access) {
  if (isGuest(access) || !access.canReadWorkspace)
    throw new MeetCallAccessError(403, 'Whiteboard access denied');
  const db = await adminDb();
  const links = await readLinks(db, access.meeting.id);
  const boards = await readBoards(
    db,
    access.meeting.ws_id,
    links.map((link) => link.whiteboard_id)
  );
  return {
    links: boards
      .filter((board) => !board.archived_at)
      .map((board) => ({
        boardId: board.id as string,
        title: board.title as string,
      })),
  };
}

export async function listMeetingWhiteboards(access: Access) {
  await proveBoardAdmission(access);
  const db = await adminDb();
  const { ws_id: wsId, id: meetingId } = access.meeting;
  const [links, manage] = await Promise.all([
    readLinks(db, meetingId),
    canManage(access, db),
  ]);
  const boards = new Map(
    (
      await readBoards(
        db,
        wsId,
        links.map((link) => link.whiteboard_id)
      )
    ).map((board) => [board.id as string, board])
  );
  const secret = process.env.MEET_REALTIME_TOKEN_SECRET?.trim();
  const visible = links.flatMap((link) => {
    const board = boards.get(link.whiteboard_id);
    const role = roleOf(access, link.guest_access);
    if (!board || board.archived_at || !role) return [];
    return [
      {
        boardId: link.whiteboard_id,
        title: board.title as string,
        role,
        ...(manage ? { guestAccess: link.guest_access } : {}),
        // Only people who may open a board learn the key presence names it by.
        ...(secret
          ? {
              presenceKey: boardPresenceKey(
                secret,
                meetingId,
                link.whiteboard_id
              ),
            }
          : {}),
      },
    ];
  });
  let available: { id: string; title: string }[] = [];
  if (manage) {
    const { data, error } = await db
      .from('workspace_whiteboards')
      .select('id, title')
      .eq('ws_id', wsId)
      .is('archived_at', null)
      .order('updated_at', { ascending: false })
      .limit(50);
    if (error)
      throw new MeetCallAccessError(503, 'Whiteboards are unavailable');
    const linked = new Set(links.map((link) => link.whiteboard_id));
    available = (data ?? []).filter((board) => !linked.has(board.id));
  }
  let activeBoardId: string | null | undefined;
  if (!isGuest(access) && access.canReadWorkspace && visible.length > 0) {
    const instances = await readSeriesActivityInstancesSafe(
      access.user.id,
      meetingId,
      'board'
    );
    const active = instances.find(
      (item) =>
        item.isActive &&
        item.externalResourceId &&
        visible.some((link) => link.boardId === item.externalResourceId)
    );
    if (active?.externalResourceId) activeBoardId = active.externalResourceId;
  }
  return {
    canManage: manage,
    links: visible,
    ...(activeBoardId ? { activeBoardId } : {}),
    available,
    // Managers learn whether `draw` access lets guests draw yet.
    ...(manage ? { guestDraw: isMeetGuestWhiteboardDrawEnabled() } : {}),
  };
}

export async function joinMeetingWhiteboard(access: Access, id: string) {
  await proveBoardAdmission(access);
  const db = await adminDb();
  const { ws_id: wsId, id: meetingId } = access.meeting;
  const link = (await readLinks(db, meetingId)).find(
    (row) => row.whiteboard_id === id
  );
  const [board] = await readBoards(db, wsId, [id]);
  const open = checkBoardOpen({
    link: link ?? null,
    board: board ? { ws_id: wsId, archived_at: board.archived_at } : null,
    meetingWsId: wsId,
  });
  if (!open.ok || !board)
    throw new MeetCallAccessError(404, 'Whiteboard not found');
  const role = roleOf(access, open.guestAccess);
  if (!role) throw new MeetCallAccessError(403, 'Whiteboard access denied');
  const actorKind =
    !isGuest(access) && access.canReadWorkspace ? 'member' : 'guest';
  const { ticketTtlSeconds } = boardSocketBudget(actorKind);
  const secret = process.env.MEET_REALTIME_TOKEN_SECRET;
  const ticket: BoardTicket = boardTicketSchema.parse({
    aud: BOARD_TICKET_AUDIENCE,
    kind: 'join',
    meetingId,
    wsId,
    boardId: id,
    actorKind,
    userId: access.user.id,
    displayName: access.displayName,
    role,
    exp: Math.floor(Date.now() / 1000) + ticketTtlSeconds,
  });
  // Anonymous guests never name a board in room presence.
  const presenceClaim =
    secret?.trim() && !isGuest(access)
      ? signBoardPresenceClaim(secret, {
          roomId: `${wsId}:${meetingId}`,
          accountId: access.user.id,
          key: boardPresenceKey(secret, meetingId, id),
          exp: ticket.exp,
        })
      : undefined;
  return {
    endpoint: whiteboardEndpoint().toString(),
    token: signRealtimePayload(ticket, secret),
    ...(presenceClaim ? { presenceClaim } : {}),
    role,
    refreshSeconds: Math.floor(ticketTtlSeconds / 2),
    board: { id, title: board.title as string },
    // The board names people by a per-board id, never their user id.
    user: {
      id: boardActorId(secret ?? '', id, access.user.id),
      displayName: access.displayName,
    },
  };
}

/** The RPCs enforce host or admin; their refusals map to HTTP statuses. */
async function rpc<T>(name: string, args: Record<string, unknown>) {
  try {
    return await accountPrivateRpc<T>(name, args);
  } catch (error) {
    if (error instanceof AccountServiceError)
      throw new MeetCallAccessError(error.status, 'Whiteboard action failed');
    throw error;
  }
}

function member(access: Access) {
  if (isGuest(access) || !access.canReadWorkspace)
    throw new MeetCallAccessError(403, 'Workspace access required');
  return access;
}

async function link(
  access: Access,
  id: string,
  requested: BoardGuestAccess | undefined
) {
  const actor = member(access).user.id;
  const meetingId = access.meeting.id;
  const row = await rpc<Row>('link_meet_whiteboard', {
    p_actor_id: actor,
    p_meeting_id: meetingId,
    p_whiteboard_id: id,
    p_guest_access: requested ?? 'view',
  });
  // Linking an existing pair keeps its stored access; apply an explicit request.
  if (requested && row.guest_access !== requested)
    return rpc<Row>('set_meet_whiteboard_guest_access', {
      p_actor_id: actor,
      p_meeting_id: meetingId,
      p_whiteboard_id: id,
      p_guest_access: requested,
    });
  return row;
}

function defaultBoardTitle(meetingName?: string | null) {
  const cleaned = meetingName?.trim();
  if (!cleaned) return 'Whiteboard';
  return cleaned.slice(0, 120);
}

function seriesGuestAccess(
  metadata: Record<string, unknown> | undefined
): BoardGuestAccess | undefined {
  const parsed = boardGuestAccessSchema.safeParse(metadata?.guestAccess);
  return parsed.success ? parsed.data : undefined;
}

export async function runMeetingWhiteboardAction(
  access: Access,
  action: Exclude<WhiteboardAction, { action: 'join' }>
) {
  await proveAdmission(access);
  const actor = member(access).user.id;
  const meetingId = access.meeting.id;
  const wsId = access.meeting.ws_id;
  if (action.action === 'ensure') {
    const db = await adminDb();
    if (!(await canManage(access, db)))
      throw new MeetCallAccessError(
        403,
        'Only the host or an admin can add a board'
      );
    const [links, seriesInstances] = await Promise.all([
      readLinks(db, meetingId),
      readSeriesActivityInstancesSafe(actor, meetingId, 'board'),
    ]);
    if (links.length > 0) {
      const boards = new Map(
        (
          await readBoards(
            db,
            wsId,
            links.map((item) => item.whiteboard_id)
          )
        ).map((board) => [board.id as string, board])
      );
      const validLinks = links.filter((item) => {
        const board = boards.get(item.whiteboard_id);
        return !!board && !board.archived_at;
      });
      if (validLinks.length > 0) {
        const activeSeriesId = seriesInstances.find(
          (item) => item.isActive && item.externalResourceId
        )?.externalResourceId;
        const chosen =
          validLinks.find((item) => item.whiteboard_id === activeSeriesId) ??
          validLinks[0]!;
        const board = boards.get(chosen.whiteboard_id);
        await syncSeriesActivityInstanceSafe({
          actorId: actor,
          meetingId,
          activityKind: 'board',
          title:
            (typeof board?.title === 'string' && board.title) ||
            defaultBoardTitle(access.meeting.name),
          externalResourceId: chosen.whiteboard_id,
          metadata: { guestAccess: chosen.guest_access },
          mode: 'link_or_activate',
        });
        return {
          boardId: chosen.whiteboard_id,
          guestAccess: chosen.guest_access,
          reused: true,
        };
      }
    }
    for (const instance of seriesInstances) {
      if (!instance.externalResourceId) continue;
      const [board] = await readBoards(db, wsId, [instance.externalResourceId]);
      if (!board || board.archived_at) continue;
      const row = await link(
        access,
        instance.externalResourceId,
        action.guestAccess ?? seriesGuestAccess(instance.metadata) ?? 'view'
      );
      await syncSeriesActivityInstanceSafe({
        actorId: actor,
        meetingId,
        activityKind: 'board',
        title:
          (typeof board.title === 'string' && board.title) || instance.title,
        externalResourceId: instance.externalResourceId,
        metadata: { guestAccess: row.guest_access },
        mode: 'link_or_activate',
      });
      return {
        boardId: instance.externalResourceId,
        guestAccess: row.guest_access,
        reused: true,
      };
    }
    const title =
      action.title?.trim() || defaultBoardTitle(access.meeting.name);
    const { data, error } = await db
      .from('workspace_whiteboards')
      .insert({
        ws_id: wsId,
        creator_id: actor,
        title,
      })
      .select('id')
      .single();
    if (error || !data)
      throw new MeetCallAccessError(
        error?.message?.includes('WHITEBOARD_CREATE_RATE_LIMIT_EXCEEDED')
          ? 429
          : 503,
        'Whiteboard could not be created'
      );
    try {
      const row = await link(access, data.id, action.guestAccess);
      const synced = await syncSeriesActivityInstanceSafe({
        actorId: actor,
        meetingId,
        activityKind: 'board',
        title,
        externalResourceId: data.id,
        metadata: { guestAccess: row.guest_access },
        mode: 'reuse_or_create',
      });
      if (synced?.externalResourceId && synced.externalResourceId !== data.id) {
        const [winner] = await readBoards(db, wsId, [
          synced.externalResourceId,
        ]);
        if (winner && !winner.archived_at) {
          const winnerRow = await link(
            access,
            synced.externalResourceId,
            action.guestAccess ?? seriesGuestAccess(synced.metadata) ?? 'view'
          );
          await rpc('unlink_meet_whiteboard', {
            p_actor_id: actor,
            p_meeting_id: meetingId,
            p_whiteboard_id: data.id,
          }).catch(() => undefined);
          await db.from('workspace_whiteboards').delete().eq('id', data.id);
          return {
            boardId: synced.externalResourceId,
            guestAccess: winnerRow.guest_access,
            reused: true,
          };
        }
      }
      return {
        boardId: data.id,
        guestAccess: row.guest_access,
        reused: false,
      };
    } catch (error) {
      await db.from('workspace_whiteboards').delete().eq('id', data.id);
      throw error;
    }
  }
  if (action.action === 'create') {
    const db = await adminDb();
    if (!(await canManage(access, db)))
      throw new MeetCallAccessError(
        403,
        'Only the host or an admin can add a board'
      );
    const { data, error } = await db
      .from('workspace_whiteboards')
      .insert({
        ws_id: wsId,
        creator_id: actor,
        title: action.title,
      })
      .select('id')
      .single();
    if (error || !data)
      throw new MeetCallAccessError(
        error?.message?.includes('WHITEBOARD_CREATE_RATE_LIMIT_EXCEEDED')
          ? 429
          : 503,
        'Whiteboard could not be created'
      );
    try {
      const row = await link(access, data.id, action.guestAccess);
      await syncSeriesActivityInstanceSafe({
        actorId: actor,
        meetingId,
        activityKind: 'board',
        title: action.title,
        externalResourceId: data.id,
        metadata: { guestAccess: row.guest_access },
        mode: 'create_fresh',
      });
      return { boardId: data.id, guestAccess: row.guest_access };
    } catch (error) {
      // The board only exists to be linked; remove it when linking is refused.
      await db.from('workspace_whiteboards').delete().eq('id', data.id);
      throw error;
    }
  }
  if (action.action === 'link') {
    const row = await link(access, action.boardId, action.guestAccess);
    const db = await adminDb();
    const [board] = await readBoards(db, wsId, [action.boardId]);
    await syncSeriesActivityInstanceSafe({
      actorId: actor,
      meetingId,
      activityKind: 'board',
      title:
        (typeof board?.title === 'string' && board.title) ||
        defaultBoardTitle(access.meeting.name),
      externalResourceId: action.boardId,
      metadata: { guestAccess: row.guest_access },
      mode: 'link_or_activate',
    });
    return { boardId: action.boardId, guestAccess: row.guest_access };
  }
  if (action.action === 'unlink') {
    try {
      await rpc('unlink_meet_whiteboard', {
        p_actor_id: actor,
        p_meeting_id: meetingId,
        p_whiteboard_id: action.boardId,
      });
    } catch (error) {
      // A second unlink finds the link already gone, which is the goal.
      if (!(error instanceof MeetCallAccessError && error.status === 404))
        throw error;
    }
    return { boardId: action.boardId, unlinked: true };
  }
  const row = await rpc<Row>('set_meet_whiteboard_guest_access', {
    p_actor_id: actor,
    p_meeting_id: meetingId,
    p_whiteboard_id: action.boardId,
    p_guest_access: action.guestAccess,
  });
  return { boardId: action.boardId, guestAccess: row.guest_access };
}
