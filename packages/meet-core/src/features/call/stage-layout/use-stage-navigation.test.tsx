// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  currentRoomView,
  surfaceFromView,
} from '../components/room-navigation-policy';
import { useRoomNavigation } from '../hooks/use-room-navigation';
import { paneOfActivity } from './layout-model';
import { canMirrorActivity, useStageNavigation } from './use-stage-navigation';
import { useStageLayout } from './use-stage-layout';

vi.mock('../hooks/use-room-navigation', () => ({
  useRoomNavigation: vi.fn(() => ({})),
}));

type Options = Parameters<typeof useRoomNavigation>[0];
const navigation = () =>
  vi.mocked(useRoomNavigation).mock.calls.at(-1)?.[0] as Options;

let stage: ReturnType<typeof useStageLayout>;
const onDrawer = vi.fn();
const onBroughtIn = vi.fn();
const onNavigate = vi.fn();
const source = { id: 'navigation', leader: 'Lan', kind: 'summon' } as const;

function Harness() {
  stage = useStageLayout({
    accountId: 'u',
    meetingId: 'm',
    isAvailable: () => true,
    tier: 'desktop',
  });
  useStageNavigation({
    room: {} as Options['room'],
    stage,
    drawer: 'chat',
    onDrawer,
    onBroughtIn,
    onNavigate,
    ready: true,
    access: { browse: true, account: true, tools: true, toolIds: [] },
  });
  return null;
}

beforeEach(() => {
  onDrawer.mockClear();
  onBroughtIn.mockClear();
  onNavigate.mockClear();
  render(<Harness />);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('shares the activity in the focused pane as the room view', () => {
  expect(currentRoomView(navigation().surface)).toEqual({ surface: 'stage' });
  act(() => {
    stage.open('programming');
  });
  expect(currentRoomView(navigation().surface)).toEqual({
    surface: 'programming',
  });
  act(() => {
    stage.open('tool:live-qa');
  });
  expect(currentRoomView(navigation().surface)).toEqual({
    surface: 'tool',
    toolId: 'live-qa',
  });
  // The chat drawer is not a surface and stays what it was.
  expect(navigation().surface.drawer).toBe('chat');
});

it('shares the Tuturuuu Whiteboard as the board view for Summon and Follow', () => {
  act(() => {
    stage.open('board');
  });
  expect(navigation().surface.tool).toBe('board');
  // The people panel summons and follows to this same view.
  expect(currentRoomView(navigation().surface)).toEqual({ surface: 'board' });
});

it('opens a summoned activity beside what is open and keeps the chat drawer', () => {
  act(() => {
    stage.open('programming');
  });
  const next = surfaceFromView({ surface: 'tool', toolId: 'live-qa' }, 'chat');
  act(() => {
    navigation().apply(next, { forced: false, source });
  });
  expect(stage.openIds).toEqual(['programming', 'tool:live-qa']);
  expect(stage.focused).toBe('tool:live-qa');
  expect(onDrawer).toHaveBeenLastCalledWith('chat');
  expect(onBroughtIn).not.toHaveBeenCalled();
  expect(onNavigate).toHaveBeenCalledWith({
    id: source.id,
    leader: source.leader,
    kind: 'invited-summon',
  });
});

it('shows a summoned activity alone for the "only" placement and restores on back', () => {
  act(() => {
    stage.open('programming');
    stage.open('document');
  });
  const next = surfaceFromView({ surface: 'tool', toolId: 'live-qa' }, 'chat');
  let result: ReturnType<Options['apply']>;
  act(() => {
    result = navigation().apply(next, {
      forced: true,
      placement: 'only',
      source,
    });
  });
  expect(stage.openIds).toEqual(['tool:live-qa']);
  expect(stage.focused).toBe('tool:live-qa');
  act(() => result?.back?.());
  expect(stage.openIds).toEqual(['programming', 'document']);
});

it('keeps the person’s own arrangement while following and restores it on return', () => {
  act(() => stage.open('programming'));
  act(() => navigation().onFollowStart?.());
  act(() => {
    navigation().apply(surfaceFromView({ surface: 'document' }, 'chat'), {
      forced: true,
      layout: {
        root: {
          kind: 'pane',
          id: 'p1',
          tabs: ['document'],
          active: 'document',
        },
        focusedPaneId: 'p1',
        maximizedPaneId: null,
      },
    });
  });
  expect(stage.openIds).toEqual(['document']);
  act(() => navigation().onReturn?.());
  expect(stage.openIds).toEqual(['programming']);
});

it('focuses the pane that already has a summoned activity, even as a hidden tab', () => {
  act(() => {
    for (const id of ['a', 'b', 'c', 'tool:live-qa', 'd']) stage.open(id);
  });
  // tool:live-qa and d are tabs of one pane; d is in front.
  const pane = paneOfActivity(stage.layout, 'tool:live-qa');
  expect(pane?.active).toBe('d');
  act(() => {
    stage.open('a');
  });
  expect(stage.focused).toBe('a');
  act(() =>
    navigation().apply(
      surfaceFromView({ surface: 'tool', toolId: 'live-qa' }, null),
      { forced: true }
    )
  );
  expect(stage.focused).toBe('tool:live-qa');
  expect(stage.layout.focusedPaneId).toBe(pane?.id);
  expect(stage.openIds).toHaveLength(5);
});

it('marks a host-forced collaboration move so the person may open it', () => {
  act(() =>
    navigation().apply(surfaceFromView({ surface: 'document' }, null), {
      forced: true,
    })
  );
  expect(onBroughtIn).toHaveBeenCalledTimes(1);
  expect(stage.focused).toBe('document');
});

it('leaves open activities alone when brought to the stage', () => {
  act(() => {
    stage.open('programming');
  });
  act(() =>
    navigation().apply(surfaceFromView({ surface: 'stage' }, 'chat'), {
      forced: true,
      source,
    })
  );
  expect(stage.openIds).toEqual(['programming']);
  expect(onDrawer).toHaveBeenLastCalledWith('chat');
  expect(onNavigate).not.toHaveBeenCalled();
});

it('mirrors an empty people view without revealing activities', () => {
  act(() => {
    navigation().apply(surfaceFromView({ surface: 'stage' }, null), {
      forced: false,
      source: { ...source, kind: 'follow' },
      layout: { root: null, focusedPaneId: null, maximizedPaneId: null },
    });
  });
  expect(onNavigate).not.toHaveBeenCalled();
});

it('returns to the previous activity without notifying incoming navigation', () => {
  act(() => stage.open('programming'));
  const next = surfaceFromView({ surface: 'document' }, null);
  let back: (() => void) | undefined;
  act(() => {
    back = navigation().apply(next, { forced: true, source })?.back;
  });
  expect(onNavigate).toHaveBeenCalledTimes(1);
  expect(onDrawer).toHaveBeenLastCalledWith(null);
  act(() => back?.());
  expect(stage.focused).toBe('programming');
  expect(onDrawer).toHaveBeenLastCalledWith('chat');
  expect(onNavigate).toHaveBeenCalledTimes(1);
});

it('replaces open activities when summoned with placement="only" and restores them on back()', () => {
  act(() => {
    stage.open('programming');
    stage.open('document');
  });
  expect(stage.openIds).toEqual(['programming', 'document']);
  const next = surfaceFromView({ surface: 'board' }, null);
  let back: (() => void) | undefined;
  act(() => {
    back = navigation().apply(next, {
      forced: true,
      source,
      placement: 'only',
    })?.back;
  });
  expect(stage.openIds).toEqual(['board']);
  expect(stage.focused).toBe('board');
  act(() => back?.());
  expect(stage.openIds).toEqual(['programming', 'document']);
  expect(stage.focused).toBe('document');
});

it('lets a guest follow onto the Tuturuuu Whiteboard only when allowed', () => {
  const guest = { browse: true, account: false, tools: true, toolIds: [] };
  expect(canMirrorActivity('board', guest, false)).toBe(false);
  expect(canMirrorActivity('board', guest, true)).toBe(false);
  expect(canMirrorActivity('board', guest, false, true)).toBe(true);
  // The switch reaches only the board, never Co-Programming or the document.
  expect(canMirrorActivity('programming', guest, true, true)).toBe(false);
  expect(canMirrorActivity('document', guest, true, true)).toBe(false);
  expect(canMirrorActivity('whiteboard', guest, false)).toBe(true);
});

it('hands Summon placements to a shared activity opener when one is given', () => {
  cleanup();
  const openActivity = vi.fn();
  function WithOpener() {
    stage = useStageLayout({
      accountId: 'u',
      meetingId: 'm',
      isAvailable: () => true,
      tier: 'desktop',
    });
    useStageNavigation({
      room: {} as Options['room'],
      stage,
      drawer: null,
      onDrawer,
      onBroughtIn,
      openActivity,
      ready: true,
      access: { browse: true, account: true, tools: true, toolIds: [] },
    });
    return null;
  }
  render(<WithOpener />);
  const next = surfaceFromView({ surface: 'tool', toolId: 'polls' }, null);
  act(() => {
    navigation().apply(next, { forced: true, placement: 'only', source });
  });
  act(() => {
    navigation().apply(next, { forced: true, source });
  });
  expect(openActivity.mock.calls).toEqual([
    [{ id: 'tool:polls', placement: 'only' }],
    [{ id: 'tool:polls', placement: 'alongside' }],
  ]);
});
