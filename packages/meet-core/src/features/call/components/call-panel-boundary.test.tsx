// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { ResizableCallPanel } from './resizable-call-panel';

// The renderer chunk fails to load, as it does in a tab opened before a deploy.
vi.mock('next/dynamic', () => ({
  default: () =>
    function FailedChunk(): never {
      throw new TypeError('Failed to fetch dynamically imported module');
    },
}));

const { ChatMessageBody } = await import('./chat-message-body');

/** Stands in for the room route's boundary, the "Unable to connect" screen. */
class RouteBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <p>{messages.meet.call.join_error_title}</p>
    ) : (
      this.props.children
    );
  }
}

const panelState = { failing: false };
function FlakyPanel() {
  if (panelState.failing) throw new Error('panel render failed');
  return <p>Panel content</p>;
}

function Call({ panel }: { panel: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <RouteBoundary>
        <main>Call stage</main>
        <ResizableCallPanel label="Chat" onClose={() => undefined}>
          {panel}
        </ResizableCallPanel>
      </RouteBoundary>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps a panel failure inside the panel and retries it in place', () => {
  panelState.failing = true;
  render(<Call panel={<FlakyPanel />} />);
  expect(screen.getByText('Call stage')).toBeTruthy();
  expect(screen.queryByText(messages.meet.call.join_error_title)).toBeNull();
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain(messages.meet.call.panel_error_title);
  panelState.failing = false;
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.panel_error_retry })
  );
  expect(screen.getByText('Panel content')).toBeTruthy();
  expect(screen.getByText('Call stage')).toBeTruthy();
});

it('shows chat messages as plain text when the renderer chunk cannot load', () => {
  render(
    <Call
      panel={
        <>
          <ChatMessageBody body={'hello **team**\nsecond line'} />
          <ChatMessageBody assistant body="An answer from Mira" />
        </>
      }
    />
  );
  expect(screen.getByText('Call stage')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(messages.meet.call.join_error_title)).toBeNull();
  expect(screen.getByText(/hello \*\*team\*\*/u).textContent).toBe(
    'hello **team**\nsecond line'
  );
  expect(screen.getByText('An answer from Mira')).toBeTruthy();
});
