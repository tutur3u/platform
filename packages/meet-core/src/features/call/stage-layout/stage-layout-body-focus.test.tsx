// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { StageLayoutView } from './stage-layout-view';
import { useStageLayout } from './use-stage-layout';

const icon = () => null;
let controller: ReturnType<typeof useStageLayout>;

function Harness({ onChoose }: { onChoose: (id: string) => void }) {
  const stage = useStageLayout({
    accountId: 'user',
    meetingId: 'meeting',
    isAvailable: () => true,
    tier: 'desktop',
  });
  controller = stage;
  return (
    <>
      <button type="button" onClick={() => stage.open('Polls')}>
        Open polls
      </button>
      <button type="button" onClick={() => stage.open('Document')}>
        Open document
      </button>
      <StageLayoutView
        controller={stage}
        peopleCount={2}
        stage={null}
        activities={stage.openIds.map((id) => ({
          id,
          title: id,
          icon,
          content: (
            <>
              <input aria-label={`${id} input`} />
              <button type="button" onClick={() => onChoose(id)}>
                {`${id} option`}
              </button>
            </>
          ),
        }))}
      />
    </>
  );
}

const pane = (title: string) =>
  screen.getByLabelText(title, { selector: '[data-pane-id]' });

function view() {
  const onChoose = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Harness onChoose={onChoose} />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open polls' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open document' }));
  // Opening Document focuses its pane, so Polls starts unfocused.
  expect(pane('Polls').getAttribute('data-focused')).toBeNull();
  return { onChoose };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('focuses a pane when its body is pressed and still delivers the click', () => {
  const { onChoose } = view();
  const option = screen.getByRole('button', { name: 'Polls option' });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
  expect(pane('Polls').getAttribute('data-focused')).toBe('true');
  expect(pane('Document').getAttribute('data-focused')).toBeNull();
  expect(onChoose).toHaveBeenCalledTimes(1);
  expect(onChoose).toHaveBeenCalledWith('Polls');
});

it('keeps keyboard focus in the input the person pressed', () => {
  view();
  const input = screen.getByRole('textbox', { name: 'Polls input' });
  fireEvent.pointerDown(input);
  act(() => input.focus());
  expect(pane('Polls').getAttribute('data-focused')).toBe('true');
  expect(document.activeElement).toBe(input);
});

it('focuses a pane when keyboard focus enters its body', () => {
  view();
  const input = screen.getByRole('textbox', { name: 'Polls input' });
  act(() => input.focus());
  expect(pane('Polls').getAttribute('data-focused')).toBe('true');
});

it('does not rewrite the layout when the focused pane body is pressed', () => {
  view();
  const before = controller.layout;
  fireEvent.pointerDown(
    screen.getByRole('button', { name: 'Document option' })
  );
  expect(controller.layout).toBe(before);
});
