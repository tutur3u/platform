import { z } from 'zod';
import type { MeetRealtimeTokenPayload } from './primitives';
import { isMeetRoomAdmin, meetRoomAdminKey } from './room-admins';

/** Most individual grants and open edit requests one room keeps. */
export const PROGRAMMING_ACCESS_LIMIT = 64;
export const PROGRAMMING_REQUEST_LIMIT = 32;

const accessKey = z.string().min(1).max(128);

/**
 * Who may change and run the room's Co-programming resource. Keys are the
 * room-admin keys (account, else device). Hosts and room admins always hold
 * every capability; everyone else is view-only unless granted here.
 */
export const programmingAccessSchema = z.object({
  editors: z.array(accessKey).max(PROGRAMMING_ACCESS_LIMIT).default([]),
  runners: z.array(accessKey).max(PROGRAMMING_ACCESS_LIMIT).default([]),
  everyoneEdit: z.boolean().default(false),
  everyoneRun: z.boolean().default(false),
  everyoneCursors: z.boolean().default(false),
  requests: z
    .array(
      z.object({
        key: accessKey,
        name: z.string().max(100),
        at: z.number().int().nonnegative(),
      })
    )
    .max(PROGRAMMING_REQUEST_LIMIT)
    .default([]),
  revision: z.number().int().nonnegative().default(0),
});
export type ProgrammingAccess = z.infer<typeof programmingAccessSchema>;

export const DEFAULT_PROGRAMMING_ACCESS: ProgrammingAccess = {
  editors: [],
  runners: [],
  everyoneEdit: false,
  everyoneRun: false,
  everyoneCursors: false,
  requests: [],
  revision: 0,
};

export function readProgrammingAccess(value: unknown): ProgrammingAccess {
  const parsed = programmingAccessSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : DEFAULT_PROGRAMMING_ACCESS;
}

export type ProgrammingCapabilities = {
  admin: boolean;
  edit: boolean;
  run: boolean;
  cursors: boolean;
  requested: boolean;
};

/** The single capability rule the room, the Meet API and the UI share. */
export function programmingCapabilities(
  access: ProgrammingAccess | undefined,
  actor: {
    key: string | undefined;
    admin: boolean;
  }
): ProgrammingCapabilities {
  const policy = access ?? DEFAULT_PROGRAMMING_ACCESS;
  const key = actor.key;
  const edit =
    actor.admin ||
    policy.everyoneEdit ||
    (!!key && policy.editors.includes(key));
  const run =
    actor.admin ||
    policy.everyoneRun ||
    (!!key && policy.runners.includes(key));
  return {
    admin: actor.admin,
    edit,
    run,
    cursors: edit || policy.everyoneCursors,
    requested:
      !!key && !edit && policy.requests.some((entry) => entry.key === key),
  };
}

export function tokenProgrammingCapabilities(
  access: ProgrammingAccess | undefined,
  token: MeetRealtimeTokenPayload
) {
  return programmingCapabilities(access, {
    key: meetRoomAdminKey(token),
    admin: isMeetRoomAdmin(token),
  });
}

export const programmingAccessCommandSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('programming.access.set'),
      /** A participant's room key; absent for room-wide switches. */
      key: accessKey.optional(),
      edit: z.boolean().optional(),
      run: z.boolean().optional(),
      everyoneEdit: z.boolean().optional(),
      everyoneRun: z.boolean().optional(),
      everyoneCursors: z.boolean().optional(),
      /** Clears every grant and request: only room admins keep control. */
      takeBack: z.literal(true).optional(),
      /**
       * Re-checks one person after their room-admin role was removed; the
       * room reports them as revoked when they no longer hold edit.
       */
      revokeSync: accessKey.optional(),
      /** Answers a raised hand: approve grants edit, deny drops the request. */
      request: z
        .object({ key: accessKey, approve: z.boolean() })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('programming.access.request'),
      raise: z.boolean(),
      name: z.string().max(100).optional(),
    })
    .strict(),
]);
export type ProgrammingAccessCommand = z.infer<
  typeof programmingAccessCommandSchema
>;

function toggle(list: string[], key: string, on: boolean | undefined) {
  if (on === undefined) return list;
  const without = list.filter((entry) => entry !== key);
  return on ? [...without, key] : without;
}

/**
 * Applies a host or participant command to the policy. Returns the next
 * policy, or an error string when the actor may not make this change.
 */
export function nextProgrammingAccess(
  current: ProgrammingAccess,
  command: ProgrammingAccessCommand,
  actor: { key: string; admin: boolean; name: string; now: number }
): ProgrammingAccess | { error: string; status: number } {
  if (command.action === 'programming.access.request') {
    const caps = programmingCapabilities(current, actor);
    if (command.raise && caps.edit)
      return { error: 'Already an editor', status: 409 };
    const requests = current.requests.filter(
      (entry) => entry.key !== actor.key
    );
    if (command.raise) {
      if (requests.length >= PROGRAMMING_REQUEST_LIMIT)
        return { error: 'Too many edit requests', status: 429 };
      requests.push({
        key: actor.key,
        name: (command.name ?? actor.name).slice(0, 100),
        at: actor.now,
      });
    }
    return { ...current, requests, revision: current.revision + 1 };
  }
  if (!actor.admin) return { error: 'Room admin access required', status: 403 };
  if (command.takeBack)
    return {
      ...DEFAULT_PROGRAMMING_ACCESS,
      revision: current.revision + 1,
    };
  let next: ProgrammingAccess = { ...current };
  if (command.everyoneEdit !== undefined)
    next.everyoneEdit = command.everyoneEdit;
  if (command.everyoneRun !== undefined) next.everyoneRun = command.everyoneRun;
  if (command.everyoneCursors !== undefined)
    next.everyoneCursors = command.everyoneCursors;
  if (command.key) {
    next.editors = toggle(next.editors, command.key, command.edit);
    next.runners = toggle(next.runners, command.key, command.run);
    if (command.edit)
      next.requests = next.requests.filter(
        (entry) => entry.key !== command.key
      );
  }
  if (command.request) {
    const { key, approve } = command.request;
    if (!next.requests.some((entry) => entry.key === key) && approve)
      return { error: 'No such edit request', status: 404 };
    next = {
      ...next,
      editors: approve ? toggle(next.editors, key, true) : next.editors,
      requests: next.requests.filter((entry) => entry.key !== key),
    };
  }
  if (
    next.editors.length > PROGRAMMING_ACCESS_LIMIT ||
    next.runners.length > PROGRAMMING_ACCESS_LIMIT
  )
    return { error: 'Too many programming grants', status: 429 };
  return { ...next, revision: current.revision + 1 };
}

/** Keys whose edit right a policy change just removed. */
export function revokedProgrammingEditors(
  before: ProgrammingAccess,
  after: ProgrammingAccess,
  present: string[]
) {
  return present.filter(
    (key) =>
      programmingCapabilities(before, { key, admin: false }).edit &&
      !programmingCapabilities(after, { key, admin: false }).edit
  );
}
