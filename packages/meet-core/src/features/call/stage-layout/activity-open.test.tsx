// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  openActivity,
  readActivityPlacementPreference,
  resolveActivityOpenAction,
  writeActivityPlacementPreference,
} from './activity-open';
import { ActivityOpenPlacementDialog } from './activity-open-placement-dialog';
import {
  EMPTY_LAYOUT,
  openActivities,
  openActivity as openLayoutActivity,
} from './layout-model';
import { useActivityOpenPrompt } from './use-activity-open-prompt';
import { useStageLayout } from './use-stage-layout';

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('activity-open pure logic and coordinated Lane L7 helper', () => {
  it('supports only and alongside placement in layout-model', () => {
    const first = openLayoutActivity(EMPTY_LAYOUT, 'board', { maxPanes: 3 });
    const alongside = openLayoutActivity(first, 'programming', {
      maxPanes: 3,
      placement: 'alongside',
    });
    expect(openActivities(alongside)).toEqual(['board', 'programming']);

    const only = openLayoutActivity(alongside, 'document', {
      maxPanes: 3,
      placement: 'only',
    });
    expect(openActivities(only)).toEqual(['document']);

    const alreadySole = openLayoutActivity(only, 'document', {
      maxPanes: 3,
      placement: 'only',
    });
    expect(alreadySole).toBe(only);
  });

  it('forwards placement and force through the exported openActivity helper', () => {
    const open = vi.fn();
    openActivity({ open }, { id: 'board', placement: 'only', force: true });
    expect(open).toHaveBeenCalledWith('board', {
      placement: 'only',
      force: true,
    });
    openActivity({ open }, { id: 'programming', placement: 'alongside' });
    expect(open).toHaveBeenCalledWith('programming', {
      placement: 'alongside',
      force: undefined,
    });
  });

  it('resolves focus, direct open, remembered preference, and prompt cases', () => {
    expect(
      resolveActivityOpenAction({
        targetId: 'board',
        openIds: ['board', 'programming'],
        rememberedPlacement: null,
      })
    ).toEqual({ kind: 'focus' });

    expect(
      resolveActivityOpenAction({
        targetId: 'board',
        openIds: [],
        rememberedPlacement: null,
      })
    ).toEqual({ kind: 'open', placement: 'alongside' });

    expect(
      resolveActivityOpenAction({
        targetId: 'programming',
        openIds: ['board'],
        rememberedPlacement: null,
      })
    ).toEqual({ kind: 'prompt' });

    expect(
      resolveActivityOpenAction({
        targetId: 'programming',
        openIds: ['board'],
        rememberedPlacement: 'only',
      })
    ).toEqual({ kind: 'open', placement: 'only' });
  });

  it('opens beside the others without asking where only one pane fits', () => {
    expect(
      resolveActivityOpenAction({
        targetId: 'programming',
        openIds: ['board'],
        rememberedPlacement: null,
        maxPanes: 1,
      })
    ).toEqual({ kind: 'open', placement: 'alongside' });
    // A remembered choice still wins, so "Only this" keeps closing the rest.
    expect(
      resolveActivityOpenAction({
        targetId: 'programming',
        openIds: ['board'],
        rememberedPlacement: 'only',
        maxPanes: 1,
      })
    ).toEqual({ kind: 'open', placement: 'only' });
  });

  it('remembers and clears placement preference per user and meeting session', () => {
    expect(readActivityPlacementPreference('u1', 'm1')).toBeNull();
    writeActivityPlacementPreference('u1', 'm1', 'only');
    expect(readActivityPlacementPreference('u1', 'm1')).toBe('only');
    expect(readActivityPlacementPreference('u2', 'm1')).toBeNull();
    writeActivityPlacementPreference('u1', 'm1', null);
    expect(readActivityPlacementPreference('u1', 'm1')).toBeNull();
  });
});

describe('useActivityOpenPrompt and ActivityOpenPlacementDialog', () => {
  const copy = messages.meet.call.activity_placement;

  function Harness({
    canBroadcast = false,
    onHostLaunch = vi.fn(),
    tier = 'desktop',
  }: {
    canBroadcast?: boolean;
    onHostLaunch?: (id: string, placement: 'only' | 'alongside') => void;
    tier?: 'phone' | 'desktop';
  }) {
    const stage = useStageLayout({
      accountId: 'u1',
      meetingId: 'm1',
      isAvailable: () => true,
      tier,
    });
    const prompt = useActivityOpenPrompt({
      stage,
      openIds: stage.openIds,
      accountId: 'u1',
      meetingId: 'm1',
      canBroadcast,
      onHostLaunch,
    });
    return (
      <NextIntlClientProvider locale="en" messages={messages}>
        <div data-testid="open-ids">{stage.openIds.join(',')}</div>
        <div data-testid="pref">{prompt.preference ?? 'ask'}</div>
        <button
          type="button"
          onClick={() => prompt.requestOpen('board', { label: 'Whiteboard' })}
        >
          open-board
        </button>
        <button
          type="button"
          onClick={() =>
            prompt.requestOpen('programming', { label: 'Co-Programming' })
          }
        >
          open-programming
        </button>
        <button
          type="button"
          onClick={() =>
            prompt.requestOpen('document', { label: 'Live document' })
          }
        >
          open-document
        </button>
        <button type="button" onClick={() => prompt.setPreference(null)}>
          reset-pref
        </button>
        <ActivityOpenPlacementDialog
          pending={prompt.pending}
          canBroadcast={prompt.canBroadcast}
          onConfirm={prompt.confirmPrompt}
          onCancel={prompt.cancelPrompt}
        />
      </NextIntlClientProvider>
    );
  }

  it('never asks on a phone, where the stage shows one activity at a time', () => {
    const onHostLaunch = vi.fn();
    render(<Harness tier="phone" canBroadcast onHostLaunch={onHostLaunch} />);
    fireEvent.click(screen.getByText('open-board'));
    fireEvent.click(screen.getByText('open-programming'));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Both stay open; the one pane shows the newer activity.
    expect(screen.getByTestId('open-ids').textContent).toBe(
      'board,programming'
    );
    // Others keep their activities: the phone host's open is not a close.
    expect(onHostLaunch).toHaveBeenLastCalledWith('programming', 'alongside');
  });

  it('keeps the dialog title clear of its close button on phones', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('open-board'));
    fireEvent.click(screen.getByText('open-programming'));
    const title = screen.getByText('How should Co-Programming open?');
    expect(title.parentElement?.className).toContain('max-sm:px-6');
  });

  it('opens first activity without prompting, then asks on second activity and remembers choice', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('open-board'));
    expect(screen.getByTestId('open-ids').textContent).toBe('board');
    expect(screen.queryByRole('dialog')).toBeNull();

    // Opening a second activity opens the DS placement dialog.
    fireEvent.click(screen.getByText('open-programming'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('How should Co-Programming open?')).toBeTruthy();

    // Remember choice + pick "Only this activity".
    fireEvent.click(screen.getByLabelText(copy.remember_session));
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(copy.only_label) })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('open-ids').textContent).toBe('programming');
    expect(screen.getByTestId('pref').textContent).toBe('only');

    // Subsequent open reuses remembered "only" choice without prompting.
    fireEvent.click(screen.getByText('open-document'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('open-ids').textContent).toBe('document');

    // Clearing preference restores prompting.
    fireEvent.click(screen.getByText('reset-pref'));
    expect(screen.getByTestId('pref').textContent).toBe('ask');
    fireEvent.click(screen.getByText('open-board'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(copy.alongside_label) })
    );
    expect(screen.getByTestId('open-ids').textContent).toBe('document,board');
  });

  it('broadcasts host layout choice to the room when host confirms', () => {
    const onHostLaunch = vi.fn();
    render(<Harness canBroadcast onHostLaunch={onHostLaunch} />);
    fireEvent.click(screen.getByText('open-board'));
    expect(onHostLaunch).toHaveBeenCalledWith('board', 'alongside');

    fireEvent.click(screen.getByText('open-programming'));
    const broadcastCheckbox = screen.getByLabelText(copy.broadcast_room);
    expect(broadcastCheckbox.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(copy.only_label) })
    );
    expect(onHostLaunch).toHaveBeenLastCalledWith('programming', 'only');
    expect(screen.getByTestId('open-ids').textContent).toBe('programming');
  });

  it('exposes stage.openActivity on useStageLayout', () => {
    let controller: ReturnType<typeof useStageLayout>;
    function StageProbe() {
      controller = useStageLayout({
        accountId: 'u1',
        meetingId: 'm2',
        isAvailable: () => true,
        tier: 'desktop',
      });
      return null;
    }
    render(<StageProbe />);
    act(() => {
      controller.openActivity({ id: 'board', placement: 'alongside' });
      controller.openActivity({ id: 'document', placement: 'alongside' });
    });
    expect(controller!.openIds).toEqual(['board', 'document']);
    act(() => {
      controller.openActivity({ id: 'programming', placement: 'only' });
    });
    expect(controller!.openIds).toEqual(['programming']);
  });
});
