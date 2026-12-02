// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { usePaneHeaderTitle } from './activity-shell';
import type { ViewportTier } from './layout-model';
import { StageLayoutView } from './stage-layout-view';
import { useStageLayout } from './use-stage-layout';

let controller: ReturnType<typeof useStageLayout>;
const icon = () => null;

function Board() {
  usePaneHeaderTitle('Maths revision');
  return <p>canvas</p>;
}

function Stage({ tier }: { tier: ViewportTier }) {
  controller = useStageLayout({
    accountId: 'u',
    meetingId: 'm',
    isAvailable: () => true,
    tier,
  });
  return (
    <StageLayoutView
      controller={controller}
      peopleCount={2}
      stage={null}
      activities={controller.openIds.map((id) => ({
        id,
        title: id === 'board' ? 'Whiteboard' : 'Polls',
        icon,
        content: id === 'board' ? <Board /> : <p>polls</p>,
      }))}
    />
  );
}

function show(tier: ViewportTier, ...ids: string[]) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Stage tier={tier} />
    </NextIntlClientProvider>
  );
  act(() => {
    for (const id of ids) controller.open(id);
  });
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('names what is open in the title row and keeps the activity name on controls', () => {
  show('desktop', 'board');
  expect(screen.getByRole('heading', { name: 'Maths revision' })).toBeTruthy();
  expect(screen.queryByText('Whiteboard')).toBeNull();
  expect(screen.getByRole('region', { name: 'Whiteboard' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Close Whiteboard' })).toBeTruthy();
});

it('names it on its tab beside other activities', () => {
  show('tablet', 'tool:polls', 'tool:quiz', 'board');
  expect(screen.getByRole('tab', { name: 'Maths revision' })).toBeTruthy();
});

it('names it on the phone switcher', () => {
  show('phone', 'tool:polls', 'board');
  expect(screen.getByRole('button', { name: 'Maths revision' })).toBeTruthy();
});

it('returns the activity name when it closes', () => {
  show('desktop', 'board');
  act(() => controller.close('board'));
  act(() => controller.open('tool:polls'));
  expect(screen.getByRole('heading', { name: 'Polls' })).toBeTruthy();
});

it('marks the focused pane and the selected tab with the primary color', () => {
  show('tablet', 'board', 'tool:polls', 'tool:quiz');
  const selected = screen
    .getAllByRole('tab')
    .find((tab) => tab.getAttribute('aria-selected') === 'true');
  expect(selected?.className).toContain('bg-primary');
  const focused = document.querySelector<HTMLElement>('[data-focused]');
  expect(focused?.className).toContain('border-primary');
  expect(within(focused!).getAllByRole('button').length).toBeGreaterThan(0);
});
