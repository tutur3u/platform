import { z } from 'zod';
import type { MeetRealtimeTokenPayload } from './primitives';
import { roomSettingsMessage } from './room-controls';
import {
  applyRoomProgrammingMira,
  programmingMiraRead,
  programmingMiraResolutionPending,
} from './room-programming-mira';
import { takeActorRateLimitWindow } from './actor-rate-limit';
import { isMeetRoomAdmin, meetRoomAdminKey } from './room-admins';
import {
  nextProgrammingAccess,
  programmingAccessCommandSchema,
  programmingCapabilities,
  readProgrammingAccess,
  revokedProgrammingEditors,
  tokenProgrammingCapabilities,
} from './room-programming-access';
import type { RoomServiceState } from './room-service';

export const meetingProgrammingSchema = z
  .object({
    kind: z.enum(['playground', 'problem']),
    id: z.uuid(),
    runId: z.uuid().optional(),
    runStartedAt: z.number().int().nonnegative().optional(),
    language: z.enum([
      'python',
      'javascript',
      'typescript',
      'c',
      'cpp',
      'java',
      'rust',
      'go',
      'ruby',
      'php',
      'shell',
    ]),
  })
  .strict();
export type MeetingProgramming = z.infer<typeof meetingProgrammingSchema>;
/** Only signed server callers can set a selection after resource authorization. */
export function applyRoomProgramming(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown
) {
  const parsed = z
    .discriminatedUnion('action', [
      z.object({
        action: z.literal('programming.read'),
        mira: z.literal(true).optional(),
      }),
      z.object({
        action: z.literal('programming.run'),
        projectId: z.uuid(),
        runId: z.uuid(),
        startedAt: z.number().int().nonnegative(),
      }),
      z.object({
        action: z.literal('programming.set'),
        selection: meetingProgrammingSchema.nullable(),
        generation: z.uuid().optional(),
      }),
    ])
    .safeParse(input);
  if (!parsed.success) {
    const command = programmingAccessCommandSchema.safeParse(input);
    if (command.success)
      return applyProgrammingAccess(snapshot, token, command.data);
    return applyRoomProgrammingMira(
      snapshot,
      token,
      snapshot.settings?.programming ?? null,
      input
    );
  }
  const account = token.accountId ?? token.userId;
  const present = Object.values(snapshot.presence).some(
    (person) => (person.accountId ?? person.userId) === account
  );
  const admitted =
    present ||
    token.role === 'host' ||
    token.scopes.includes('meet:workspace-member') ||
    !!snapshot.approved?.[account];
  if (
    !token.scopes.includes('meet:server') ||
    !admitted ||
    (parsed.data.action === 'programming.read' &&
      parsed.data.mira &&
      !present) ||
    snapshot.ended ||
    (parsed.data.action === 'programming.set' && token.role !== 'host')
  )
    return {
      state: snapshot,
      body: { error: 'Programming access denied' },
      status: 403,
    };
  const policy = readProgrammingAccess(snapshot.settings?.programmingAccess);
  if (parsed.data.action === 'programming.read')
    return {
      state: snapshot,
      body: {
        selection: snapshot.settings?.programming ?? null,
        access: policy,
        capabilities: tokenProgrammingCapabilities(policy, token),
        ...(parsed.data.mira ? programmingMiraRead(snapshot, token) : {}),
      },
    };
  if (parsed.data.action === 'programming.run') {
    if (!tokenProgrammingCapabilities(policy, token).run)
      return {
        state: snapshot,
        body: { error: 'Run permission required' },
        status: 403,
      };
    const selection = snapshot.settings?.programming;
    if (
      selection?.kind !== 'playground' ||
      selection.id !== parsed.data.projectId
    ) {
      return {
        state: snapshot,
        body: { error: 'Playground selection changed' },
        status: 409,
      };
    }
    if (
      selection.runId === parsed.data.runId ||
      (selection.runStartedAt !== undefined &&
        selection.runStartedAt > parsed.data.startedAt)
    ) {
      return { state: snapshot, body: { selection } };
    }
    const state = {
      ...snapshot,
      settings: {
        ...snapshot.settings,
        shareNotes: snapshot.settings?.shareNotes ?? false,
        programming: {
          ...selection,
          runId: parsed.data.runId,
          runStartedAt: parsed.data.startedAt,
        },
      },
    };
    return {
      state,
      body: { selection: state.settings.programming },
      messages: [roomSettingsMessage(state)],
    };
  }
  if (programmingMiraResolutionPending(snapshot))
    return {
      state: snapshot,
      body: { error: 'A fix is being resolved' },
      status: 409,
    };
  const state = {
    ...snapshot,
    programmingMira: parsed.data.generation
      ? { generation: parsed.data.generation, presence: null }
      : undefined,
    settings: {
      ...snapshot.settings,
      shareNotes: snapshot.settings?.shareNotes ?? false,
      programming: parsed.data.selection,
    },
  };
  return {
    state,
    body: { selection: parsed.data.selection },
    messages: [roomSettingsMessage(state)],
  };
}

function admittedActor(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload
) {
  const account = token.accountId ?? token.userId;
  return Object.values(snapshot.presence).some(
    (person) => (person.accountId ?? person.userId) === account
  );
}

/**
 * Host permission changes and raised hands. Only signed server callers reach
 * this, after the Meet API resolved the caller; the room re-checks the
 * room-admin rule on its own token so a stale client cannot grant itself.
 */
function applyProgrammingAccess(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  command: Parameters<typeof nextProgrammingAccess>[1]
) {
  const present = admittedActor(snapshot, token);
  if (
    !token.scopes.includes('meet:server') ||
    snapshot.ended ||
    (!present && token.role !== 'host')
  )
    return {
      state: snapshot,
      body: { error: 'Programming access denied' },
      status: 403,
    };
  // Hands and switches are cheap to send; each actor gets a bounded budget.
  const limited = takeActorRateLimitWindow(
    `programming-access:${token.roomId}:${meetRoomAdminKey(token)}:${command.action}`,
    command.action === 'programming.access.request' ? 10 : 60,
    60_000
  );
  if (!limited.ok)
    return {
      state: snapshot,
      body: { error: 'Too many permission changes' },
      status: 429,
      retryAfterSeconds: limited.retryAfterSeconds,
    };
  const current = readProgrammingAccess(snapshot.settings?.programmingAccess);
  const capabilities = tokenProgrammingCapabilities(current, token);
  if (command.action === 'programming.access.set' && command.revokeSync) {
    if (!capabilities.admin)
      return {
        state: snapshot,
        body: { error: 'Room admin access required' },
        status: 403,
      };
    const key = command.revokeSync;
    const person = Object.values(snapshot.presence).find(
      (entry) => meetRoomAdminKey(entry) === key
    );
    // Someone who left is not demoted: their sockets are closed and their
    // ticket expires on its own.
    if (!person)
      return { state: snapshot, body: { access: current, revoked: [] } };
    const admin =
      isMeetRoomAdmin(person) || !!snapshot.roomAdmins?.includes(key);
    const edit = programmingCapabilities(current, { key, admin }).edit;
    return {
      state: snapshot,
      body: { access: current, revoked: edit ? [] : [key] },
    };
  }
  const next = nextProgrammingAccess(current, command, {
    key: meetRoomAdminKey(token),
    admin: capabilities.admin,
    name: token.displayName ?? '',
    now: Date.now(),
  });
  if ('error' in next)
    return {
      state: snapshot,
      body: { error: next.error },
      status: next.status,
    };
  const state = {
    ...snapshot,
    settings: {
      ...snapshot.settings,
      shareNotes: snapshot.settings?.shareNotes ?? false,
      programmingAccess: next,
    },
  };
  const presentKeys = [
    ...new Set(
      Object.values(snapshot.presence)
        .filter((person) => !isMeetRoomAdmin(person))
        .map((person) => meetRoomAdminKey(person))
    ),
  ];
  return {
    state,
    body: {
      access: next,
      revoked: revokedProgrammingEditors(current, next, presentKeys),
    },
    messages: [roomSettingsMessage(state)],
  };
}
