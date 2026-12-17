// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { SettingsDialogFocusContext } from '@tuturuuu/ui/hooks/use-settings-dialog-focus-return';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import {
  type ComponentProps,
  type ReactNode,
  useContext,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const viewport = vi.hoisted(() => ({ wide: false }));

/** `useWideCallBar` reads `(min-width: 1280px)`; jsdom has no matchMedia. */
function stubWide() {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('1280px') ? viewport.wide : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/** The real focus return and open state around a stand-in for the pages. */
vi.mock('../../meet-settings/meet-settings-dialog', () => ({
  MeetSettingsDialog: function StandIn({
    defaultTab,
  }: {
    defaultTab?: string | null;
  }) {
    const restoreFocus = useContext(SettingsDialogFocusContext);
    return (
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={restoreFocus}
      >
        <DialogTitle>Meeting settings</DialogTitle>
        <output>{defaultTab ?? 'default page'}</output>
      </DialogContent>
    );
  },
}));

import {
  MeetSettingsProvider,
  useOpenMeetSettings,
} from '../../meet-settings/open-settings';
import { MeetSettingsMount } from '../../meet-settings/settings-mount';
import { CallHeaderActions } from './call-header-actions';

const call = messages.meet.call;

function Page({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <NuqsTestingAdapter hasMemory>
          <MeetSettingsProvider account={null}>{children}</MeetSettingsProvider>
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

type Props = ComponentProps<typeof CallHeaderActions>;

/** Renders every slot, each in its own region, the way the call bar places them. */
function show(props: Partial<Props> = {}) {
  stubWide();
  const base: Omit<Props, 'slot'> = {
    notice: null,
    settings: (fallback) => (
      <MeetSettingsMount place="call" fallback={fallback} />
    ),
    share: null,
    ...props,
  };
  render(
    <Page>
      <section aria-label="status">
        <CallHeaderActions slot="status" {...base} />
      </section>
      <section aria-label="device">
        <CallHeaderActions slot="device" {...base} />
      </section>
      <section aria-label="bar">
        <CallHeaderActions slot="bar" {...base} />
      </section>
      <section aria-label="menu">
        <CallHeaderActions slot="menu" {...base} />
      </section>
    </Page>
  );
}

const region = (name: string) => within(screen.getByRole('region', { name }));

const everyControl: Partial<Props> = {
  mira: <span>private assistant</span>,
  roomMira: <button type="button">Mira</button>,
  notice: <span>notice</span>,
  share: <button type="button">Share</button>,
  audio: <button type="button">audio</button>,
  attendance: <button type="button">attendance</button>,
};

afterEach(() => {
  cleanup();
  viewport.wide = false;
  document.documentElement.style.fontSize = '';
});

it('keeps the transcript notice and the mounted dialogs in the status slot only', () => {
  viewport.wide = true;
  show(everyControl);
  const status = region('status');
  expect(status.getByText('notice')).toBeTruthy();
  expect(status.getByText('private assistant')).toBeTruthy();
  for (const name of ['Mira', 'Share', 'audio', 'attendance'])
    expect(status.queryByRole('button', { name })).toBeNull();
  // The settings dialog has no trigger of its own; the bar's More opens it.
  expect(
    screen.queryByRole('button', { name: call.settings_title })
  ).toBeNull();
});

it('puts Mira, Attendance, Audio and Invite in the bar from xl up, each once and captioned', () => {
  viewport.wide = true;
  show(everyControl);
  const bar = region('bar');
  const order = ['Mira', 'attendance', 'audio', 'Share'].map((name) =>
    bar.getByRole('button', { name })
  );
  order.slice(1).forEach((control, index) => {
    const before = order[index] as HTMLElement;
    expect(
      before.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
  const captions = [
    ...bar.getAllByText(/./, { selector: 'span[aria-hidden]' }),
  ].map((node) => node.textContent);
  expect(captions).toEqual([
    call.bar.mira,
    call.bar.attendance,
    call.bar.audio,
    call.bar.invite,
  ]);
  expect(region('device').queryByRole('button')).toBeNull();
  expect(region('menu').queryByRole('button')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'audio' })).toHaveLength(1);
});

it('below xl keeps Mira in the bar, Audio beside the camera, and the rest in More', () => {
  show(everyControl);
  expect(region('bar').getByRole('button', { name: 'Mira' })).toBeTruthy();
  expect(region('bar').queryByRole('button', { name: 'audio' })).toBeNull();
  expect(region('device').getByRole('button', { name: 'audio' })).toBeTruthy();
  const menu = region('menu');
  expect(menu.getByRole('button', { name: 'attendance' })).toBeTruthy();
  expect(menu.getByRole('button', { name: 'Share' })).toBeTruthy();
  expect(menu.getByText(call.bar.attendance)).toBeTruthy();
  expect(menu.getByText(call.bar.invite)).toBeTruthy();
  expect(menu.queryByRole('button', { name: 'audio' })).toBeNull();
  for (const name of ['Mira', 'audio', 'attendance', 'Share'])
    expect(screen.getAllByRole('button', { name })).toHaveLength(1);
});

it('keeps the phone places from xl up when large text takes the phone layout', () => {
  viewport.wide = true;
  // A 1024 px window at 200% text is 32 root ems, under the wide bar's 48.
  document.documentElement.style.fontSize = '32px';
  show(everyControl);
  expect(region('bar').getByRole('button', { name: 'Mira' })).toBeTruthy();
  expect(region('bar').queryByRole('button', { name: 'audio' })).toBeNull();
  expect(region('device').getByRole('button', { name: 'audio' })).toBeTruthy();
  const menu = region('menu');
  expect(menu.getByRole('button', { name: 'attendance' })).toBeTruthy();
  expect(menu.getByRole('button', { name: 'Share' })).toBeTruthy();
});

it('omits rows for controls a presence-only room does not have', () => {
  show();
  expect(region('menu').queryByRole('button')).toBeNull();
  expect(region('device').queryByRole('button')).toBeNull();
  expect(region('bar').queryByRole('button')).toBeNull();
});

it('makes each More row a 44 px target that a label tap activates', () => {
  const toggled = vi.fn();
  show({
    attendance: (
      <button onClick={toggled} type="button">
        roll call
      </button>
    ),
  });
  const label = region('menu').getByText(call.bar.attendance);
  const row = label.closest('[data-slot="call-room-menu-row"]') as HTMLElement;
  expect(row.className).toContain('min-h-11');
  fireEvent.click(label);
  expect(toggled).toHaveBeenCalledTimes(1);
  // A tap on the control itself is not doubled by the row.
  fireEvent.click(screen.getByRole('button', { name: 'roll call' }));
  expect(toggled).toHaveBeenCalledTimes(2);
});

it("ignores clicks inside a More control's own portaled popover", () => {
  const toggled = vi.fn();
  show({
    attendance: (
      <>
        <button onClick={toggled} type="button">
          attendance
        </button>
        {createPortal(<div data-testid="roster">roster</div>, document.body)}
      </>
    ),
  });
  fireEvent.click(screen.getByTestId('roster'));
  expect(toggled).not.toHaveBeenCalled();
});

const dialogName = { name: 'Meeting settings' };

function OpenFromElsewhere() {
  const open = useOpenMeetSettings();
  return (
    <button type="button" onClick={() => open?.('room_mira')}>
      Mira settings
    </button>
  );
}

const closeSettings = async () => {
  expect(await screen.findByRole('dialog', dialogName)).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: 'Escape',
  });
  await waitFor(() =>
    expect(screen.queryByRole('dialog', dialogName)).toBeNull()
  );
};

it('opens linked settings from a control in the bar', async () => {
  show({ roomMira: <OpenFromElsewhere /> });
  const link = screen.getByRole('button', { name: 'Mira settings' });
  link.focus();
  fireEvent.click(link);
  expect(await screen.findByText('room_mira')).toBeTruthy();
  await closeSettings();
  await waitFor(() => expect(document.activeElement).toBe(link));
});

/** The Mira popover's settings link, which closes the popover as it opens. */
function MiraPopover() {
  const [open, setOpen] = useState(false);
  const openSettings = useOpenMeetSettings();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button">Mira</button>
      </PopoverTrigger>
      <PopoverContent>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            openSettings?.('room_mira');
          }}
        >
          Mira settings
        </button>
      </PopoverContent>
    </Popover>
  );
}

it('returns focus to the Mira button after settings open from its closing popover', async () => {
  show({ roomMira: <MiraPopover /> });
  const mira = screen.getByRole('button', { name: 'Mira' });
  fireEvent.click(mira);
  fireEvent.click(await screen.findByRole('button', { name: 'Mira settings' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Mira settings' })).toBeNull()
  );
  await closeSettings();
  await waitFor(() => expect(document.activeElement).toBe(mira));
});

/** Opens settings from code, as a timer or a room event would. */
const fromCode: { open?: ((page?: string) => void) | null } = {};
function CodeOpener() {
  fromCode.open = useOpenMeetSettings();
  return null;
}

it("falls back to the call bar's More, not an earlier control or the page, when settings open without an opener", async () => {
  show({
    roomMira: (
      <>
        <OpenFromElsewhere />
        <CodeOpener />
        <button type="button" data-call-more-trigger="">
          Bar more
        </button>
      </>
    ),
  });
  // An unrelated control had focus earlier, then lost it.
  const earlier = screen.getByRole('button', { name: 'Mira settings' });
  earlier.focus();
  earlier.blur();
  expect(document.activeElement).toBe(document.body);
  act(() => fromCode.open?.('room_mira'));
  await closeSettings();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Bar more' })
    )
  );
});
