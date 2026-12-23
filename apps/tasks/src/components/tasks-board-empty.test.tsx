// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TasksBoardEmpty } from './tasks-board-empty';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/empty', () => ({ Empty: () => null }));
vi.mock('@tuturuuu/tasks-ui/tu-do/boards/create-board-anywhere-dialog', () => ({
  CreateBoardAnywhereDialog: () => null,
}));

let visibility: DocumentVisibilityState = 'visible';
const reload = vi.fn();

function open(state: DocumentVisibilityState, loadedAhead = true) {
  visibility = state;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility
  );
  vi.stubGlobal('location', { reload });
  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(<TasksBoardEmpty loadedAhead={loadedAhead} wsId="ws-1" />)
  );
  return root;
}

function turn(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  reload.mockReset();
});

it('asks for a board once a page loaded out of sight is seen', () => {
  const root = open('hidden');
  turn('hidden');
  expect(reload).not.toHaveBeenCalled();
  turn('visible');
  expect(reload).toHaveBeenCalledTimes(1);
  turn('hidden');
  turn('visible');
  expect(reload).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

it('asks at once when the person came while it was loading', () => {
  const root = open('visible');
  expect(reload).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

it('never loads an ordinary empty page again, nor one that was left', () => {
  for (const state of ['visible', 'hidden'] as const) {
    const root = open(state, false);
    turn('hidden');
    turn('visible');
    act(() => root.unmount());
  }
  const left = open('hidden');
  act(() => left.unmount());
  turn('visible');
  expect(reload).not.toHaveBeenCalled();
});
