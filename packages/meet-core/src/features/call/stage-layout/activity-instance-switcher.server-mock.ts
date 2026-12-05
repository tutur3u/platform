import { vi } from 'vitest';

export type Card = { front: string; back: string };
export type Instance = {
  id: string;
  seriesKey: string;
  meetingId: string | null;
  activityKind: 'live-flashcards';
  title: string;
  externalResourceId: string | null;
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
};

/** The saved instances the mocked internal API serves to the switcher tests. */
export const server = {
  instances: [] as Instance[],
  manage: true,
  updates: [] as Array<Record<string, unknown>>,
  error: vi.fn(),
  /** Fails a switch to this instance, as a dropped request does. */
  failSwitchTo: null as string | null,
  /** Fails every archive request. */
  failArchive: false,
};

export const internalApiMock = {
  listMeetActivityInstances: vi.fn(async () => ({
    canManage: server.manage,
    seriesKey: 'meeting:m',
    activeInstanceId: server.instances.find((i) => i.isActive)?.id ?? null,
    instances: server.instances.map((item) => ({ ...item })),
  })),
  updateMeetActivityInstances: vi.fn(
    async (_meetingId: string, action: Record<string, unknown>) => {
      server.updates.push(action);
      const find = (id: unknown) => {
        const item = server.instances.find((i) => i.id === id);
        if (!item) throw new Error('missing instance');
        return item;
      };
      if (action.action === 'switch') {
        if (action.instanceId === server.failSwitchTo)
          throw new Error('switch failed');
        for (const item of server.instances)
          item.isActive = item.id === action.instanceId;
        return { instance: { ...find(action.instanceId) } };
      }
      if (action.action === 'update') {
        const item = find(action.instanceId);
        if (
          action.expectedActiveInstanceId &&
          server.instances.find((i) => i.isActive)?.id !==
            action.expectedActiveInstanceId
        )
          throw Object.assign(new Error('Activity instance changed'), {
            status: 409,
          });
        if (action.metadata)
          item.metadata = action.metadata as Record<string, unknown>;
        const patch = (action.metadataPatch ?? {}) as Record<string, unknown>;
        if (patch.archived === true && server.failArchive)
          throw new Error('archive failed');
        // The server refuses to archive the active instance.
        if (patch.archived === true && item.isActive)
          throw Object.assign(new Error('Active activity instance'), {
            status: 409,
          });
        item.metadata = { ...item.metadata, ...patch };
        for (const [key, value] of Object.entries(patch))
          if (value === null) delete item.metadata[key];
        if (action.title) item.title = action.title as string;
        return { instance: { ...item } };
      }
      if (action.action === 'create') {
        for (const item of server.instances) item.isActive = false;
        const created = {
          id: `00000000-0000-4000-8000-${String(server.instances.length + 1).padStart(12, '0')}`,
          seriesKey: 'meeting:m',
          meetingId: 'deck-switch-test',
          activityKind: 'live-flashcards' as const,
          title: action.title as string,
          externalResourceId: null,
          metadata: action.metadata as Record<string, unknown>,
          isActive: true,
          createdAt: '2026-12-04T00:00:00.000Z',
          updatedAt: '2026-12-04T00:00:00.000Z',
          lastUsedAt: '2026-12-04T00:00:00.000Z',
        };
        server.instances.push(created);
        return { instance: { ...created } };
      }
      throw new Error(`unexpected action ${String(action.action)}`);
    }
  ),
};

export const sonnerMock = { toast: { error: server.error } };
