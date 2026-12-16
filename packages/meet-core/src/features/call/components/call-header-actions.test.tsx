// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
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

const phone = vi.hoisted(() => ({ on: false, narrow: false }));
vi.mock('../phone/use-phone-chrome', () => ({
  usePhoneChrome: () => phone.on,
  useNarrowPhoneViewport: () => phone.narrow,
}));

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

function show(props: Partial<Props> = {}) {
  render(
    <Page>
      <CallHeaderActions
        clock={null}
        notice={null}
        settings={(fallback) => (
          <MeetSettingsMount place="call" fallback={fallback} />
        )}
        share={null}
        {...props}
      />
    </Page>
  );
}

const everyControl: Partial<Props> = {
  clock: <span data-testid="clock">12:00</span>,
  mira: <button type="button">Mira</button>,
  notice: <span>notice</span>,
  share: <button type="button">Share</button>,
  audio: <button type="button">audio</button>,
};

afterEach(() => {
  cleanup();
  phone.on = false;
  phone.narrow = false;
});

it('keeps every control in the original order off a phone, with settings left to the call bar', () => {
  show(everyControl);
  expect(
    screen.queryByRole('button', { name: call.settings_title })
  ).toBeNull();
  const order = [
    screen.getByText('notice'),
    screen.getByRole('button', { name: 'Mira' }),
    screen.getByRole('button', { name: 'audio' }),
    screen.getByTestId('clock'),
    screen.getByRole('button', { name: 'Share' }),
  ];
  order.slice(1).forEach((control, index) => {
    const before = order[index] as HTMLElement;
    expect(
      before.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
  expect(screen.queryByRole('button', { name: call.more_actions })).toBeNull();
});

it('keeps the timer, Mira and Share on a phone and moves the rest into More', () => {
  phone.on = true;
  show(everyControl);
  expect(screen.getByTestId('clock')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mira' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
  // Capture and consent stay mounted in the bar.
  expect(screen.getByText('notice')).toBeTruthy();
  expect(screen.queryByText('audio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  for (const name of ['audio', call.settings_title])
    expect(screen.getByRole('button', { name })).toBeTruthy();
  expect(screen.getByText(call.audio_control)).toBeTruthy();
  expect(screen.getByText(call.settings_title)).toBeTruthy();
});

it('moves Share into More on ultra-narrow viewports (320px) so the bar never overflows', () => {
  phone.on = true;
  phone.narrow = true;
  show(everyControl);
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  const shareButton = screen.getByRole('button', { name: 'Share' });
  expect(shareButton).toBeTruthy();
  expect(shareButton.closest('li')?.textContent).toContain(call.share.button);
});

it('omits rows for controls a presence-only room does not have', () => {
  phone.on = true;
  show();
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  expect(
    screen.getByRole('button', { name: call.settings_title })
  ).toBeTruthy();
  expect(screen.queryByText(call.audio_control)).toBeNull();
});

it('makes each More row a 44 px target that a label tap activates', () => {
  phone.on = true;
  const toggled = vi.fn();
  show({
    audio: (
      <button onClick={toggled} type="button">
        volume
      </button>
    ),
  });
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  const row = screen.getByText(call.audio_control).closest('li') as HTMLElement;
  expect(row.className).toContain('min-h-11');
  expect(row.className).toContain('[&_button]:size-11');
  fireEvent.click(screen.getByText(call.audio_control));
  expect(toggled).toHaveBeenCalledTimes(1);
  // A tap on the control itself is not doubled by the row.
  fireEvent.click(screen.getByRole('button', { name: 'volume' }));
  expect(toggled).toHaveBeenCalledTimes(2);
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

it('opens linked settings off a phone, where the header has no settings control', async () => {
  show({ mira: <OpenFromElsewhere /> });
  const link = screen.getByRole('button', { name: 'Mira settings' });
  link.focus();
  fireEvent.click(link);
  expect(await screen.findByText('room_mira')).toBeTruthy();
  await closeSettings();
  await waitFor(() => expect(document.activeElement).toBe(link));
});

it('opens linked settings on a phone while More is closed', async () => {
  phone.on = true;
  show({ mira: <OpenFromElsewhere /> });
  expect(screen.queryByRole('dialog')).toBeNull();
  const link = screen.getByRole('button', { name: 'Mira settings' });
  link.focus();
  fireEvent.click(link);
  expect(await screen.findByText('room_mira')).toBeTruthy();
  await closeSettings();
  await waitFor(() => expect(document.activeElement).toBe(link));
});

it('returns focus to a control on screen after settings open from More', async () => {
  phone.on = true;
  show();
  const more = screen.getByRole('button', { name: call.more_actions });
  fireEvent.click(more);
  fireEvent.click(screen.getByText(call.settings_title));
  await closeSettings();
  await waitFor(() => {
    const active = document.activeElement as HTMLElement;
    expect(
      active === more ||
        active.getAttribute('aria-label') === call.settings_title
    ).toBe(true);
  });
});

it("ignores clicks inside a More control's own portaled popover", () => {
  phone.on = true;
  const toggled = vi.fn();
  show({
    audio: (
      <>
        <button onClick={toggled} type="button">
          audio
        </button>
        {createPortal(
          <div data-testid="volume-slider">slider</div>,
          document.body
        )}
      </>
    ),
  });
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  fireEvent.click(screen.getByTestId('volume-slider'));
  expect(toggled).not.toHaveBeenCalled();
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
  phone.on = true;
  show({ mira: <MiraPopover /> });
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

it.each([
  ["the call bar's More", false, 'Bar more'],
  ["the header's More", true, call.more_actions],
])(
  'falls back to %s, not an earlier control or the page, when settings open without an opener',
  async (_name, onPhone, fallback) => {
    phone.on = onPhone;
    show({
      mira: (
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
        screen.getByRole('button', { name: fallback })
      )
    );
  }
);
