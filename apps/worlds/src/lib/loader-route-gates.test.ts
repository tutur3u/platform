import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route as LabsRoute } from '../routes/labs.index.tsx';
import { Route as LabsAccessRoute } from '../routes/labs.request-access.tsx';
import { Route as MindBoardRoute } from '../routes/mind.$wsId.boards.$boardId.tsx';
import { Route as MindLibraryRoute } from '../routes/mind.$wsId.index.tsx';
import { Route as MindIndexRoute } from '../routes/mind.index.tsx';
import { Route as StudioWsRoute } from '../routes/studio.$wsId.tsx';
import { Route as StudioIndexRoute } from '../routes/studio.index.tsx';
import {
  provideWorldsData,
  unavailableWorldsData,
  WorldsDataRequestError,
  type WorldsDataSource,
} from './worlds-data.ts';

const SERVER_ID = '00000000-0000-4000-8000-000000000010';

afterEach(() => {
  provideWorldsData(unavailableWorldsData)();
});

function installSpyData() {
  const data: WorldsDataSource = {
    listMindBoards: vi.fn(async () => [{ id: 'b1', title: 'Board' }]),
    createMindBoard: vi.fn(async () => {}),
    getMindBoard: vi.fn(async () => ({
      board: { id: 'b1', title: 'Board' },
      patches: [],
    })),
    proposeMindPatch: vi.fn(async () => {}),
    applyMindPatch: vi.fn(async () => {}),
    discardMindPatch: vi.fn(async () => {}),
    getLabsWorkspace: vi.fn(async () => ({
      servers: [{ id: SERVER_ID, name: 'Alpha' }],
      budget: null,
      agents: [],
      economy: null,
      sessions: [],
    })),
    getStudioWorkspace: vi.fn(async () => ({
      draft: { revision: 1, world: edufestHall },
      canEdit: true,
    })),
    saveStudioDraft: vi.fn(async () => ({ status: 'unavailable' as const })),
    generateStudioDraft: vi.fn(async () => ({ status: 'idle' as const })),
  };
  const restore = provideWorldsData(data);
  return { data, restore };
}

function invokeLoader(loader: unknown, arg: unknown): unknown {
  if (typeof loader === 'function') {
    return (loader as (input: unknown) => unknown)(arg);
  }
  if (
    typeof loader === 'object' &&
    loader !== null &&
    'handler' in loader &&
    typeof (loader as { handler?: unknown }).handler === 'function'
  ) {
    return (loader as { handler: (input: unknown) => unknown }).handler(arg);
  }
  throw new Error('Route loader is not callable');
}

const routeCases = [
  {
    name: '/mind/$wsId/',
    run: (consolidationEnabled: boolean) =>
      invokeLoader(MindLibraryRoute.options.loader, {
        context: { consolidationEnabled },
        params: { wsId: 'ws-staff' },
      }),
    method: 'listMindBoards' as const,
    expectedArgs: ['ws-staff'],
  },
  {
    name: '/mind/$wsId/boards/$boardId',
    run: (consolidationEnabled: boolean) =>
      invokeLoader(MindBoardRoute.options.loader, {
        context: { consolidationEnabled },
        params: { wsId: 'ws-staff', boardId: 'b1' },
      }),
    method: 'getMindBoard' as const,
    expectedArgs: ['ws-staff', 'b1'],
  },
  {
    name: '/labs/',
    run: (consolidationEnabled: boolean) =>
      invokeLoader(LabsRoute.options.loader, {
        context: { consolidationEnabled },
        deps: { server: SERVER_ID },
      }),
    method: 'getLabsWorkspace' as const,
    expectedArgs: [SERVER_ID],
  },
  {
    name: '/studio/$wsId',
    run: (consolidationEnabled: boolean) =>
      invokeLoader(StudioWsRoute.options.loader, {
        context: { consolidationEnabled },
        params: { wsId: 'ws-staff' },
      }),
    method: 'getStudioWorkspace' as const,
    expectedArgs: ['ws-staff'],
  },
];

describe('Worlds consolidated route loaders and redirects', () => {
  it.each([false, true])(
    'closes the request page with consolidation %s',
    (consolidationEnabled) => {
      const { data, restore } = installSpyData();
      try {
        expect(() =>
          LabsAccessRoute.options.beforeLoad?.({
            context: { consolidationEnabled },
          } as never)
        ).toThrow(expect.objectContaining({ isNotFound: true }));
        for (const fn of Object.values(data)) expect(fn).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    }
  );

  it.each(routeCases)(
    'returns null without fetching platform data for $name when consolidation is off',
    async ({ run }) => {
      const { data, restore } = installSpyData();
      try {
        await expect(Promise.resolve(run(false))).resolves.toBeNull();
        for (const fn of Object.values(data)) {
          expect(fn).not.toHaveBeenCalled();
        }
      } finally {
        restore();
      }
    }
  );

  it.each(routeCases)(
    'loads platform data for $name when consolidation is on',
    async ({ run, method, expectedArgs }) => {
      const { data, restore } = installSpyData();
      try {
        const result = await run(true);
        expect(result).not.toBeNull();
        expect(data[method]).toHaveBeenCalledExactlyOnceWith(...expectedArgs);
      } finally {
        restore();
      }
    }
  );

  it.each([401, 403])(
    'propagates %s access denial cleanly across loaders when consolidation is on',
    async (status) => {
      const deny = () => Promise.reject(new WorldsDataRequestError(status));
      const restore = provideWorldsData({
        ...unavailableWorldsData,
        listMindBoards: deny,
        getMindBoard: deny,
        getLabsWorkspace: deny,
        getStudioWorkspace: deny,
      });
      try {
        await expect(routeCases[0]!.run(true)).resolves.toEqual({
          status: 'error',
        });
        for (const routeCase of routeCases.slice(1)) {
          await expect(routeCase.run(true)).rejects.toMatchObject({
            name: 'WorldsDataRequestError',
            status,
          });
        }
      } finally {
        restore();
      }
    }
  );

  it('redirects bare /mind/ and /studio/ routes to the personal workspace while preserving search', () => {
    const catchRedirect = (fn: () => unknown) => {
      try {
        fn();
      } catch (thrown) {
        return thrown as { options?: Record<string, unknown> };
      }
      return null;
    };
    const mindRedirect = catchRedirect(() =>
      MindIndexRoute.options.beforeLoad?.({ search: { lang: 'vi' } } as never)
    );
    const studioRedirect = catchRedirect(() =>
      StudioIndexRoute.options.beforeLoad?.({ search: { lang: 'vi' } } as never)
    );
    expect(mindRedirect?.options).toMatchObject({
      to: '/mind/$wsId',
      params: { wsId: 'personal' },
      search: { lang: 'vi' },
    });
    expect(studioRedirect?.options).toMatchObject({
      to: '/studio/$wsId',
      params: { wsId: 'personal' },
      search: { lang: 'vi' },
    });
  });
});
