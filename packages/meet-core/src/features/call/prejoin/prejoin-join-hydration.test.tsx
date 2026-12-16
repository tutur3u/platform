// @vitest-environment jsdom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { PrejoinStage, type PrejoinPhase } from './prejoin-stage';
import type { PrejoinCapture } from './use-prejoin-capture';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const call = messages.meet.call;

const capture = {
  devices: [],
  audioEnabled: false,
  videoEnabled: false,
  toggleAudio: vi.fn(),
  toggleVideo: vi.fn(),
  audioDeviceId: '',
  setAudioDeviceId: vi.fn(),
  videoDeviceId: '',
  setVideoDeviceId: vi.fn(),
  outputDeviceId: '',
  setOutputDeviceId: vi.fn(),
  micStream: null,
  previewStream: null,
  previewError: null,
  micError: null,
  handedOff: false,
  limited: false,
  setLimit: vi.fn(),
  handOff: vi.fn(),
  release: vi.fn(),
} as unknown as PrejoinCapture;

function Stage({
  phase,
  onSubmit,
}: {
  phase: PrejoinPhase;
  onSubmit: () => void;
}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <PrejoinStage
        capture={capture}
        name="Linh"
        onSubmit={onSubmit}
        phase={phase}
        title="Weekly sync"
      />
    </NextIntlClientProvider>
  );
}

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  cleanup();
});

function joinButton(container: ParentNode) {
  const button = [...container.querySelectorAll('button')].find((node) =>
    node.textContent?.includes(call.join_now)
  );
  if (!button) throw new Error('Join now is missing');
  return button;
}

it('serves Join now disabled and busy until its handler exists', () => {
  const html = renderToString(
    <Stage onSubmit={vi.fn()} phase={{ kind: 'ready', label: call.join_now }} />
  );
  const container = document.createElement('div');
  container.innerHTML = html;
  const button = joinButton(container);
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(button.getAttribute('data-hydrated')).toBe('false');
  expect(button.querySelector('.animate-spin')).not.toBeNull();
});

it('enables Join now after hydration and submits on the first press', () => {
  const onSubmit = vi.fn();
  const phase: PrejoinPhase = { kind: 'ready', label: call.join_now };
  const container = document.createElement('div');
  container.innerHTML = renderToString(
    <Stage onSubmit={onSubmit} phase={phase} />
  );
  document.body.append(container);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  act(() => {
    root = hydrateRoot(container, <Stage onSubmit={onSubmit} phase={phase} />);
  });
  // A hydration mismatch would mean the server and client disagree.
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
  const button = joinButton(container);
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-busy')).toBe('false');
  expect(button.querySelector('.animate-spin')).toBeNull();
  fireEvent.click(button);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it('shows the pending spinner in the same render as a connecting phase', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const element = (phase: PrejoinPhase) => (
    <Stage onSubmit={vi.fn()} phase={phase} />
  );
  container.innerHTML = renderToString(
    element({ kind: 'ready', label: call.join_now })
  );
  act(() => {
    root = hydrateRoot(
      container,
      element({ kind: 'ready', label: call.join_now })
    );
  });
  act(() =>
    root?.render(element({ kind: 'connecting', label: call.join_now }))
  );
  const button = joinButton(container);
  expect(button.disabled).toBe(true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(button.querySelector('.animate-spin')).not.toBeNull();
});

it('keeps an error phase pressable for retry once hydrated', () => {
  const onSubmit = vi.fn();
  const phase: PrejoinPhase = {
    kind: 'error',
    label: call.join_retry,
    message: 'Network',
  };
  const container = document.createElement('div');
  container.innerHTML = renderToString(
    <Stage onSubmit={onSubmit} phase={phase} />
  );
  document.body.append(container);
  act(() => {
    root = hydrateRoot(container, <Stage onSubmit={onSubmit} phase={phase} />);
  });
  const button = [...container.querySelectorAll('button')].find((node) =>
    node.textContent?.includes(call.join_retry)
  );
  expect(button?.disabled).toBe(false);
  fireEvent.click(button as HTMLButtonElement);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});
