// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  measureKeyboardOverlap,
  useMiraKeyboardAvoidance,
} from './use-mira-keyboard-avoidance';

class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  scale = 1;
}

let viewport: FakeViewport;
let frames: FrameRequestCallback[] = [];
const flushFrames = () => {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback(0);
};

beforeEach(() => {
  viewport = new FakeViewport();
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: viewport,
  });
  frames = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    frames.push(cb);
    return frames.length;
  });
});
afterEach(() => vi.restoreAllMocks());

function rectAt(bottom: number) {
  return { bottom } as DOMRect;
}

it('measures only real overlap with the visible viewport', () => {
  const node = document.createElement('div');
  node.getBoundingClientRect = () => rectAt(760);
  expect(measureKeyboardOverlap(node, { height: 800, offsetTop: 0 })).toBe(0);
  expect(measureKeyboardOverlap(node, { height: 759, offsetTop: 0 })).toBe(0);
  expect(measureKeyboardOverlap(node, { height: 460, offsetTop: 0 })).toBe(300);
  expect(measureKeyboardOverlap(node, { height: 460, offsetTop: 300 })).toBe(0);
});

function Composer() {
  const ref = useRef<HTMLDivElement>(null);
  useMiraKeyboardAvoidance(ref);
  return (
    <div ref={ref} data-testid="composer">
      <textarea aria-label="Message" />
    </div>
  );
}

it('scrolls the focused composer above a keyboard that covers it', () => {
  const { getByTestId, getByLabelText } = render(<Composer />);
  const composer = getByTestId('composer');
  const scrollIntoView = vi.fn();
  composer.scrollIntoView = scrollIntoView;
  composer.getBoundingClientRect = () => rectAt(780);

  // Keyboard opens without focus in the composer: nothing moves.
  viewport.height = 450;
  act(() => viewport.dispatchEvent(new Event('resize')));
  act(flushFrames);
  expect(scrollIntoView).not.toHaveBeenCalled();

  act(() => getByLabelText('Message').focus());
  act(flushFrames);
  expect(scrollIntoView).toHaveBeenCalledWith({
    block: 'end',
    inline: 'nearest',
  });

  // Once visible, further viewport events leave it in place.
  scrollIntoView.mockClear();
  composer.getBoundingClientRect = () => rectAt(440);
  act(() => viewport.dispatchEvent(new Event('resize')));
  act(flushFrames);
  expect(scrollIntoView).not.toHaveBeenCalled();
});
