import type { DurableObjectStorage } from '@cloudflare/workers-types';
import { z } from 'zod';
import {
  type LiveSessionClaims,
  liveSessionClaimsSchema,
} from '../../features/live-assistant/contracts';
import {
  type MemoryCommand,
  memoryCommandSchema,
} from '../../features/live-assistant/memory-command';
import { applyMemoryCommand } from './memory-store';
import { liveRoomCommand } from './room';
import { LiveDatabaseError, type LiveEnvironment } from './storage';

type Entry = {
  ownerId: string;
  meetingId: string;
  sessionId: string;
  expiresAt: number;
  mode?: 'personal' | 'room';
  eventRoom?: LiveSessionClaims['eventRoom'];
  /** The meeting's workspace, so a withdrawal can reach its room. */
  workspaceId?: string;
};
type PendingMemory = { ownerId: string; command: MemoryCommand };
const identitySchema = z.object({
  ownerId: z.uuid(),
  meetingId: z.uuid().optional(),
  sessionId: z.uuid().optional(),
  mode: z.enum(['personal', 'room']).optional(),
  eventRoom: liveSessionClaimsSchema.shape.eventRoom,
  workspaceId: z.uuid().optional(),
  command: memoryCommandSchema.optional(),
});

/** Each withdrawal step settles in time, so one stall cannot use it all. */
const WITHDRAW_STEP_MS = 4000;
function withinDeadline<T>(promise: Promise<T>, ms = WITHDRAW_STEP_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Deadline exceeded')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Runs under the owner's serial request queue. Pending writes survive process replacement. */
export async function liveRegistry(
  request: Request,
  storage: DurableObjectStorage,
  env: LiveEnvironment
) {
  const path = new URL(request.url).pathname;
  const parsed = identitySchema.safeParse(await request.json());
  if (!parsed.success) return new Response('Invalid request', { status: 400 });
  const input = parsed.data;
  let entries = (await storage.get<Entry[]>('active')) ?? [];
  const stopEntry = async (entry: Entry) => {
    const response = await env.MEET_LIVE.get(
      env.MEET_LIVE.idFromName(entry.sessionId)
    ).fetch('https://live.internal/control', {
      method: 'POST',
      body: JSON.stringify({ ...entry, action: 'stop' }),
    });
    if (!response.ok && response.status !== 410)
      throw new Error('Live privacy reset failed');
  };
  if (path === '/registry/remove') {
    await storage.put(
      'active',
      entries.filter((entry) => entry.sessionId !== input.sessionId)
    );
    return Response.json({ ok: true });
  }
  const finishMemory = async (pending: PendingMemory) => {
    if (pending.ownerId !== input.ownerId)
      throw new Error('Memory owner mismatch');
    for (const entry of entries.filter((entry) => entry.mode !== 'room')) {
      await stopEntry(entry);
    }
    let result: { ok: boolean };
    try {
      result = await applyMemoryCommand(env, pending.ownerId, pending.command);
    } catch (error) {
      if (
        !(error instanceof LiveDatabaseError) ||
        ![400, 403, 404, 409].includes(error.status)
      )
        throw error;
      result = { ok: false };
    }
    entries = entries.filter((entry) => entry.mode === 'room');
    await storage.put('active', entries);
    await storage.delete('pending-memory');
    return result;
  };
  const pending = await storage.get<PendingMemory>('pending-memory');
  if (pending) await finishMemory(pending);
  if (path === '/registry/withdraw') {
    // A withdrawn Mira confirmation ends every Private Mira session of the
    // owner and revokes the tutor chat each one could read, in every meeting.
    // Each session stops before its share is revoked, all sessions run in
    // parallel, and each step has its own deadline. The owner's own Private
    // Mira may revoke a share, never turn one on. Entries that could not be
    // stopped stay listed for a retry.
    const personal = entries.filter((entry) => entry.mode !== 'room');
    const results = await Promise.allSettled(
      personal.map(async (entry) => {
        const stopped = await withinDeadline(stopEntry(entry)).then(
          () => true,
          () => false
        );
        if (entry.workspaceId)
          await withinDeadline(
            liveRoomCommand(
              env,
              {
                ownerId: entry.ownerId,
                meetingId: entry.meetingId,
                mode: 'personal',
                eventRoom: entry.eventRoom,
              },
              {
                workspaceId: entry.workspaceId,
                isHost: false,
                displayName: 'Mira',
              },
              { action: 'mira.share.set', enabled: false }
            )
          ).catch(() => {
            console.warn('Private Mira share revoke on withdrawal failed');
          });
        if (!stopped) throw new Error('Private Mira session did not stop');
      })
    );
    const failed = personal.filter(
      (_, index) => results[index]?.status === 'rejected'
    );
    entries = [...entries.filter((entry) => entry.mode === 'room'), ...failed];
    await storage.put('active', entries);
    return failed.length
      ? new Response('Retry the withdrawal', { status: 503 })
      : Response.json({ ok: true });
  }
  if (path === '/registry/memory' && input.command) {
    const operation = { ownerId: input.ownerId, command: input.command };
    await storage.put('pending-memory', operation);
    return Response.json(await finishMemory(operation));
  }
  if (path === '/registry/register' && input.meetingId && input.sessionId) {
    const now = Date.now();
    for (const entry of entries.filter(
      (entry) => entry.expiresAt <= now && entry.sessionId !== input.sessionId
    ))
      await stopEntry(entry);
    const current = entries.filter(
      (entry) => entry.expiresAt > now || entry.sessionId === input.sessionId
    );
    const existing = current.find(
      (entry) => entry.sessionId === input.sessionId
    );
    if (existing) {
      existing.expiresAt = Date.now() + 24 * 60 * 60_000;
      existing.workspaceId ??= input.workspaceId;
      existing.eventRoom ??= input.eventRoom;
      await storage.put('active', current);
      return Response.json({ ok: true });
    }
    if (current.length >= 3)
      return new Response('Stop an existing assistant first', { status: 409 });
    current.push({
      ownerId: input.ownerId,
      meetingId: input.meetingId,
      sessionId: input.sessionId,
      mode: input.mode,
      eventRoom: input.eventRoom,
      workspaceId: input.workspaceId,
      expiresAt: Date.now() + 24 * 60 * 60_000,
    });
    await storage.put('active', current);
    return Response.json({ ok: true });
  }
  return new Response('Not found', { status: 404 });
}

/** Privacy mutations remain serialized independently of individual session commands. */
export class LiveRegistryQueue {
  private queue = Promise.resolve();
  constructor(
    private storage: DurableObjectStorage,
    private env: LiveEnvironment
  ) {}
  fetch(request: Request) {
    const result = this.queue.then(() =>
      liveRegistry(request, this.storage, this.env)
    );
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}
