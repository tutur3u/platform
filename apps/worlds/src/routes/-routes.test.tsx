// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { labsCopy } from '../components/labs/surface-copy.ts';
import { labsHandoffHref, mindCopy } from '../components/mind/surface-copy.ts';
import { renderForTest } from '../components/shell/render-for-test.tsx';
import { toggleWorldsTheme } from '../components/shell/WorldsPreferenceControls.tsx';
import { studioCopy } from '../components/studio/surface-copy.ts';
import { createWorldsTranslator, WORLDS_LOCALES } from '../i18n/messages.ts';
import {
  getWorldsConsolidationGate,
  resetWorldsConsolidationGateForTest,
} from '../lib/consolidation-gate.ts';
import { readWorldsConsolidationGate } from '../lib/consolidation-flag.ts';
import {
  validateWorldsSearch,
  worldsSectionForRoute,
} from '../lib/route-state.ts';
import { WORLDS_THEME_INIT_SCRIPT } from '../lib/theme-script.ts';
import {
  provideWorldsData,
  unavailableWorldsData,
  WorldsDataRequestError,
} from '../lib/worlds-data.ts';
import { HomePage } from './index.tsx';
import {
  LabsPage,
  loadLabsWorkspace,
  Route as LabsRoute,
} from './labs.index.tsx';
import { LabsAccessPage, loadLabsAccess } from './labs.request-access.tsx';
import { MindBoardPage } from './mind.$wsId.boards.$boardId.tsx';
import { loadMindLibrary, MindLibraryPage } from './mind.$wsId.index.tsx';
import { StudioPage } from './studio.$wsId.tsx';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  resetWorldsConsolidationGateForTest();
});

function render(node: ReactNode) {
  const view = renderForTest(node);
  cleanup = view.unmount;
  return view.container;
}

const heading = (container: HTMLElement) =>
  container.querySelector('h1')?.textContent;
const gated = (container: HTMLElement) =>
  container.querySelector('[data-testid="worlds-flag-gate"]') !== null;
const reject = () => Promise.reject(new Error('unused'));
const noop = () => {};

type Surface = (locale: 'en' | 'vi', enabled: boolean) => ReactNode;

const surfaces: Record<string, Surface> = {
  '/mind/$wsId': (locale, enabled) => (
    <MindLibraryPage
      locale={locale}
      consolidationEnabled={enabled}
      wsId="personal"
      state={enabled ? { status: 'ready', boards: [] } : null}
      onCreateBoard={reject}
    />
  ),
  '/mind/$wsId/boards/$boardId': (locale, enabled) => (
    <MindBoardPage
      locale={locale}
      consolidationEnabled={enabled}
      wsId="personal"
      detail={
        enabled ? { board: { id: 'b1', title: 'Roadmap' }, patches: [] } : null
      }
      onProposePatch={reject}
      onApplyPatch={reject}
      onDiscardPatch={noop}
    />
  ),
  '/labs': (locale, enabled) => (
    <LabsPage
      locale={locale}
      consolidationEnabled={enabled}
      workspace={
        enabled
          ? {
              servers: [],
              budget: null,
              agents: [],
              economy: null,
              sessions: [],
              importableBoards: [],
            }
          : null
      }
      selectedServerId={null}
      onSelectServer={noop}
      onImportBoard={reject}
    />
  ),
  '/labs/request-access': (locale, enabled) => (
    <LabsAccessPage
      locale={locale}
      consolidationEnabled={enabled}
      status={enabled ? 'none' : null}
      onSubmit={reject}
      onRefresh={reject}
    />
  ),
  '/studio/$wsId': (locale, enabled) => (
    <StudioPage
      locale={locale}
      consolidationEnabled={enabled}
      wsId="personal"
      workspace={
        enabled
          ? { draft: { revision: 1, world: edufestHall }, canEdit: true }
          : null
      }
      generation={{ status: 'idle' }}
      onSaveDraft={reject}
      onGenerate={noop}
      onApplyPreview={reject}
      onDiscardPreview={noop}
    />
  ),
};

const titles = {
  '/mind/$wsId': (locale: 'en' | 'vi') => mindCopy[locale].libraryTitle,
  '/mind/$wsId/boards/$boardId': () => 'Roadmap',
  '/labs': (locale: 'en' | 'vi') => labsCopy[locale].title,
  '/labs/request-access': (locale: 'en' | 'vi') => labsCopy[locale].accessTitle,
  '/studio/$wsId': (locale: 'en' | 'vi') => studioCopy[locale].title,
} satisfies Record<keyof typeof surfaces, (locale: 'en' | 'vi') => string>;

describe.each(WORLDS_LOCALES)('Worlds routes in %s', (locale) => {
  const t = createWorldsTranslator(locale);

  it.each([false, true])(
    'opens a featured booth with consolidation %s',
    (enabled) => {
      const container = render(
        <HomePage locale={locale} consolidationEnabled={enabled} />
      );
      expect(heading(container)).toBe(t('featured.title'));
      expect(container.querySelectorAll('[data-destination]')).toHaveLength(
        enabled ? 4 : 0
      );
      const link = () =>
        container.querySelector('a[aria-live]')?.getAttribute('href');
      expect(link()).toBe(`/worlds/explore?lang=${locale}&booth=1`);
      act(() =>
        container
          .querySelector<HTMLButtonElement>(
            `button[aria-label="${t('featured.previous')}"]`
          )
          ?.click()
      );
      expect(link()).toBe(`/worlds/explore?lang=${locale}&booth=55`);
    }
  );

  it.each(Object.keys(surfaces))(
    'gates %s while consolidation is off',
    (path) => {
      const container = render(surfaces[path]?.(locale, false));
      expect(gated(container)).toBe(true);
      expect(heading(container)).toBe(t('shell.flag_gate.title'));
    }
  );

  it.each(Object.keys(surfaces))(
    'renders %s while consolidation is on',
    (path) => {
      const container = render(surfaces[path]?.(locale, true));
      expect(gated(container)).toBe(false);
      expect(heading(container)).toBe(
        titles[path as keyof typeof titles](locale)
      );
    }
  );
});

describe('consolidation gate', () => {
  it('fails closed unless the Worker binding is exactly "true"', () => {
    expect(readWorldsConsolidationGate(undefined)).toEqual({
      consolidationEnabled: false,
    });
    expect(readWorldsConsolidationGate({})).toEqual({
      consolidationEnabled: false,
    });
    expect(
      readWorldsConsolidationGate({ WORLDS_CONSOLIDATION_ENABLED: 'TRUE' })
    ).toEqual({ consolidationEnabled: false });
    expect(
      readWorldsConsolidationGate({ WORLDS_CONSOLIDATION_ENABLED: 'true' })
    ).toEqual({ consolidationEnabled: true });
  });

  it('turns loader failures and malformed results into a closed gate', async () => {
    await expect(
      getWorldsConsolidationGate(() => Promise.reject(new Error('offline')))
    ).resolves.toEqual({ consolidationEnabled: false });
    resetWorldsConsolidationGateForTest();
    await expect(
      getWorldsConsolidationGate(() =>
        Promise.resolve({ consolidationEnabled: 'yes' as unknown as boolean })
      )
    ).resolves.toEqual({ consolidationEnabled: false });
  });

  it('reads the gate once per browser page session', async () => {
    const load = vi.fn(() => Promise.resolve({ consolidationEnabled: true }));
    await getWorldsConsolidationGate(load);
    await expect(getWorldsConsolidationGate(load)).resolves.toEqual({
      consolidationEnabled: true,
    });
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('route state', () => {
  it('keeps only supported languages in search', () => {
    expect(validateWorldsSearch({ lang: 'vi' })).toEqual({ lang: 'vi' });
    expect(validateWorldsSearch({ lang: 'fr' })).toEqual({});
  });

  it('marks the product home active at the root', () => {
    expect(worldsSectionForRoute('/')).toBe('hub');
    expect(worldsSectionForRoute('/mind/$wsId/')).toBe('mind');
    expect(worldsSectionForRoute('/studio/$wsId')).toBe('studio');
  });

  it('applies the stored theme before paint', () => {
    const root = document.documentElement;
    toggleWorldsTheme(root);
    const stored = root.classList.contains('dark') ? 'dark' : 'light';
    root.className = '';
    new Function(WORLDS_THEME_INIT_SCRIPT)();
    expect(root.classList.contains(stored)).toBe(true);
    expect(root.style.colorScheme).toBe(stored);
  });

  it('loads Mind boards from the data source and fails to a retryable error', async () => {
    await expect(loadMindLibrary('personal')).resolves.toEqual({
      status: 'error',
    });
    const boards = [{ id: 'b1', title: 'Roadmap' }];
    const listMindBoards = vi.fn(() => Promise.resolve(boards));
    const restore = provideWorldsData({
      ...unavailableWorldsData,
      listMindBoards,
    });
    await expect(loadMindLibrary('ws-1')).resolves.toEqual({
      status: 'ready',
      boards,
    });
    expect(listMindBoards).toHaveBeenCalledWith('ws-1');
    restore();
  });
});

describe('Mind handoff to Labs', () => {
  it.each([undefined, 'team_workspace-1'])(
    'loads and imports the preselected board for workspace %j',
    async (mindWs) => {
      const href = mindWs
        ? labsHandoffHref(mindWs, 'b1')
        : '/worlds/labs?mindBoard=b1';
      const url = new URL(href, 'https://worlds.test');
      url.searchParams.set('server', 's1');
      const root = createRootRoute({
        validateSearch: validateWorldsSearch,
        beforeLoad: () => Promise.resolve({ consolidationEnabled: true }),
      });
      const { validateSearch, loaderDeps, loader, component } =
        LabsRoute.options;
      const labs = createRoute({
        validateSearch,
        loaderDeps,
        loader,
        component,
        getParentRoute: () => root,
        path: '/labs/',
      });
      const router = createRouter({
        basepath: '/worlds',
        history: createMemoryHistory({
          initialEntries: [url.pathname + url.search],
        }),
        routeTree: root.addChildren([labs]),
      });
      const getLabsWorkspace = vi.fn(async () => ({
        servers: [{ id: 's1', name: 'Alpha' }],
        budget: null,
        agents: [],
        economy: null,
        sessions: [],
        importableBoards: [{ id: 'b1', title: 'Roadmap' }],
      }));
      const importMindBoard = vi.fn(async () => {});
      const restore = provideWorldsData({
        ...unavailableWorldsData,
        getLabsWorkspace,
        importMindBoard,
      });
      try {
        await router.load();
        render(<RouterProvider router={router} />);
        expect(getLabsWorkspace).toHaveBeenCalledWith('s1', mindWs ?? null);
        const confirm = document.querySelector<HTMLButtonElement>(
          '[role="dialog"] button[type="submit"]'
        );
        expect(confirm?.disabled).toBe(false);
        await act(async () => confirm?.click());
        expect(importMindBoard).toHaveBeenCalledExactlyOnceWith(
          's1',
          'b1',
          mindWs
        );
      } finally {
        restore();
      }
    }
  );
});

describe('Mind board actions', () => {
  const pending = {
    id: 'p1',
    summary: 'Add two nodes',
    additions: 2,
    removals: 0,
    state: 'pending' as const,
  };

  function board(onApplyPatch: (patchId: string) => Promise<void>) {
    return render(
      <MindBoardPage
        locale="vi"
        consolidationEnabled
        wsId="personal"
        detail={{
          board: { id: 'b1', title: 'Roadmap' },
          patches: [pending],
        }}
        onProposePatch={reject}
        onApplyPatch={onApplyPatch}
        onDiscardPatch={noop}
      />
    );
  }

  const applyButton = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll('button')].find(
      (button) => button.textContent === label
    );

  it('blocks a second apply while one runs and reports its failure', async () => {
    let fail: (error: Error) => void = () => {};
    const apply = vi.fn(
      () =>
        new Promise<void>((_, rejectApply) => {
          fail = rejectApply;
        })
    );
    const container = board(apply);
    const copy = mindCopy.vi;

    act(() => applyButton(container, copy.apply)?.click());
    expect(applyButton(container, copy.applying)?.disabled).toBe(true);

    await act(async () => fail(new Error('forbidden')));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      copy.patchFailed
    );
    expect(applyButton(container, copy.apply)?.disabled).toBe(false);
    expect(apply).toHaveBeenCalledExactlyOnceWith('p1');
  });

  it('stays applied while the board reloads', async () => {
    const container = board(async () => {});
    const copy = mindCopy.vi;

    await act(async () => applyButton(container, copy.apply)?.click());
    // The detail prop still says pending until the background reload lands.
    expect(container.textContent).toContain(copy.patchApplied);
    expect(applyButton(container, copy.apply)).toBeUndefined();
  });

  it('keeps the language when sending the board to Labs', () => {
    const container = board(reject);
    expect(
      [...container.querySelectorAll('a')]
        .find((link) => link.textContent === mindCopy.vi.sendToLabs)
        ?.getAttribute('href')
    ).toBe(`${labsHandoffHref('personal', 'b1')}&lang=vi`);
  });

  it('turns Labs 403 and unavailable errors into clear page states', async () => {
    const restoreForbidden = provideWorldsData({
      ...unavailableWorldsData,
      getLabsWorkspace: () => Promise.reject(new WorldsDataRequestError(403)),
    });
    try {
      await expect(loadLabsWorkspace(null, null)).resolves.toEqual({
        status: 'forbidden',
      });
    } finally {
      restoreForbidden();
    }

    const restoreUnavailable = provideWorldsData({
      ...unavailableWorldsData,
      getLabsWorkspace: () => Promise.reject(new WorldsDataRequestError(404)),
      getLabsAccess: () => Promise.reject(new WorldsDataRequestError(404)),
    });
    try {
      await expect(loadLabsWorkspace(null, null)).resolves.toEqual({
        status: 'unavailable',
      });
      await expect(loadLabsAccess()).resolves.toEqual({
        status: 'unavailable',
      });
    } finally {
      restoreUnavailable();
    }

    const forbidden = render(
      <LabsPage
        locale="en"
        consolidationEnabled
        workspace={null}
        loadIssue="forbidden"
        selectedServerId={null}
        onSelectServer={noop}
        onImportBoard={reject}
      />
    );
    expect(heading(forbidden)).toBe(labsCopy.en.accessRequiredTitle);
    expect(forbidden.querySelector('a')?.getAttribute('href')).toBe(
      '/worlds/labs/request-access?lang=en'
    );

    const unavailable = render(
      <LabsPage
        locale="vi"
        consolidationEnabled
        workspace={null}
        loadIssue="unavailable"
        selectedServerId={null}
        onSelectServer={noop}
        onImportBoard={reject}
        onRetry={noop}
      />
    );
    expect(heading(unavailable)).toBe(labsCopy.vi.unavailableTitle);
    expect(unavailable.querySelector('button')?.textContent).toBe(
      labsCopy.vi.retry
    );
  });
});
