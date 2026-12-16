// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { SettingsDialogFocusContext } from '@tuturuuu/ui/hooks/use-settings-dialog-focus-return';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { type ReactNode, useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const phone = vi.hoisted(() => ({ on: false, narrow: false }));
vi.mock('../phone/use-phone-chrome', () => ({
  usePhoneChrome: () => phone.on,
  useNarrowPhoneViewport: () => phone.narrow,
}));

import { CallHeaderActions } from './call-header-actions';
import {
  CallSettingsLinkProvider,
  useCallSettingsDialog,
  useOpenCallSettings,
} from './call-settings-link';

const call = messages.meet.call;

function show(extra: { mira?: boolean } = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallHeaderActions
        clock={<span data-testid="clock">12:00</span>}
        mira={
          extra.mira === false ? undefined : <button type="button">Mira</button>
        }
        notice={<span>notice</span>}
        settings={<button type="button">settings</button>}
        share={<button type="button">Share</button>}
        audio={<button type="button">audio</button>}
      />
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  cleanup();
  phone.on = false;
  phone.narrow = false;
});

it('keeps every control in the original order off a phone', () => {
  show();
  const order = ['notice', 'Mira', 'audio', 'settings', '12:00', 'Share'];
  const text = document.body.textContent ?? '';
  let last = -1;
  for (const label of order) {
    const index = text.indexOf(label);
    expect(index).toBeGreaterThan(last);
    last = index;
  }
  expect(screen.queryByRole('button', { name: call.more_actions })).toBeNull();
});

it('keeps the timer, Mira and Share on a phone and moves the rest into More', () => {
  phone.on = true;
  show();
  expect(screen.getByTestId('clock')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mira' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
  // Capture and consent stay mounted in the bar.
  expect(screen.getByText('notice')).toBeTruthy();
  expect(screen.queryByText('audio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  for (const name of ['audio', 'settings'])
    expect(screen.getByRole('button', { name })).toBeTruthy();
  expect(screen.getByText(call.audio_control)).toBeTruthy();
  expect(screen.getByText(call.settings_title)).toBeTruthy();
});

it('moves Share into More on ultra-narrow viewports (320px) so the bar never overflows', () => {
  phone.on = true;
  phone.narrow = true;
  show();
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  const shareButton = screen.getByRole('button', { name: 'Share' });
  expect(shareButton).toBeTruthy();
  expect(shareButton.closest('li')?.textContent).toContain(call.share.button);
});

it('omits rows for controls a presence-only room does not have', () => {
  phone.on = true;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallHeaderActions
        clock={null}
        notice={null}
        settings={<button type="button">settings</button>}
        share={null}
      />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  expect(screen.getByRole('button', { name: 'settings' })).toBeTruthy();
  expect(screen.queryByText(call.audio_control)).toBeNull();
});

it('makes each More row a 44 px target that a label tap activates', () => {
  phone.on = true;
  const opened = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallHeaderActions
        clock={null}
        notice={null}
        settings={
          <button onClick={opened} type="button">
            settings
          </button>
        }
        share={null}
      />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  const row = screen
    .getByText(call.settings_title)
    .closest('li') as HTMLElement;
  expect(row.className).toContain('min-h-11');
  expect(row.className).toContain('[&_button]:size-11');
  fireEvent.click(screen.getByText(call.settings_title));
  expect(opened).toHaveBeenCalledTimes(1);
  // A tap on the control itself is not doubled by the row.
  fireEvent.click(screen.getByRole('button', { name: 'settings' }));
  expect(opened).toHaveBeenCalledTimes(2);
});

function SettingsProbe() {
  return (
    <output>{useCallSettingsDialog().open ? 'settings open' : 'closed'}</output>
  );
}

function OpenFromElsewhere() {
  const open = useOpenCallSettings();
  return (
    <button type="button" onClick={() => open?.('mira')}>
      Mira settings
    </button>
  );
}

it('opens linked settings on a phone while More is closed', () => {
  phone.on = true;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <CallSettingsLinkProvider>
          <CallHeaderActions
            clock={null}
            notice={null}
            mira={<OpenFromElsewhere />}
            settings={<SettingsProbe />}
            share={null}
          />
        </CallSettingsLinkProvider>
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mira settings' }));
  expect(document.body.textContent).toContain('settings open');
});

it('opens linked settings from its More row', () => {
  phone.on = true;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <CallSettingsLinkProvider>
          <CallHeaderActions
            clock={null}
            notice={null}
            settings={<SettingsProbe />}
            share={null}
          />
        </CallSettingsLinkProvider>
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  fireEvent.click(screen.getByText(call.settings_title));
  expect(document.body.textContent).toContain('settings open');
});

it("ignores clicks inside a More control's own portaled popover", () => {
  phone.on = true;
  const toggled = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallHeaderActions
        clock={null}
        notice={null}
        settings={null}
        share={null}
        audio={
          <>
            <button onClick={toggled} type="button">
              audio
            </button>
            {createPortal(
              <div data-testid="volume-slider">slider</div>,
              document.body
            )}
          </>
        }
      />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  fireEvent.click(screen.getByTestId('volume-slider'));
  expect(toggled).not.toHaveBeenCalled();
});

/** A real dialog wired like the meeting settings, focus return included. */
function DialogSettings() {
  const { open, setOpen } = useCallSettingsDialog();
  const restoreFocus = useContext(SettingsDialogFocusContext);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button">hidden trigger</button>
      </DialogTrigger>
      <DialogContent onCloseAutoFocus={restoreFocus}>
        <DialogTitle>Meeting settings</DialogTitle>
      </DialogContent>
    </Dialog>
  );
}

/** The Mira popover's settings link, which closes the popover as it opens. */
function MiraPopover() {
  const [open, setOpen] = useState(false);
  const openSettings = useOpenCallSettings();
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
            openSettings?.('mira');
          }}
        >
          Mira settings
        </button>
      </PopoverContent>
    </Popover>
  );
}

function renderLinkedDialog(mira: ReactNode = <OpenFromElsewhere />) {
  phone.on = true;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <CallSettingsLinkProvider>
          <CallHeaderActions
            clock={null}
            notice={null}
            mira={mira}
            settings={<DialogSettings />}
            share={null}
          />
        </CallSettingsLinkProvider>
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
}

const focusedOutsideHiddenMount = () => {
  const active = document.activeElement as HTMLElement | null;
  return (
    !!active &&
    active !== document.body &&
    !active.closest('[data-phone-settings-mount]')
  );
};

it('returns focus to the opening control when phone settings close', async () => {
  renderLinkedDialog();
  const link = screen.getByRole('button', { name: 'Mira settings' });
  link.focus();
  fireEvent.click(link);
  expect(
    await screen.findByRole('dialog', { name: 'Meeting settings' })
  ).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: 'Escape',
  });
  await waitFor(() => expect(document.activeElement).toBe(link));
});

it('never returns focus to the hidden trigger after settings open from More', async () => {
  renderLinkedDialog();
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
  fireEvent.click(screen.getByRole('button', { name: call.settings_title }));
  expect(
    await screen.findByRole('dialog', { name: 'Meeting settings' })
  ).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: 'Escape',
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(focusedOutsideHiddenMount()).toBe(true));
});

const closeSettings = async () => {
  expect(
    await screen.findByRole('dialog', { name: 'Meeting settings' })
  ).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: 'Escape',
  });
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Meeting settings' })
    ).toBeNull()
  );
};

it('returns focus to the Mira button after settings open from its closing popover', async () => {
  renderLinkedDialog(<MiraPopover />);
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
const fromCode: { open?: (tab: string) => void } = {};
function CodeOpener() {
  fromCode.open = useOpenCallSettings();
  return null;
}

it('falls back to More, not an earlier control or the page, when settings open without an opener', async () => {
  renderLinkedDialog(
    <>
      <OpenFromElsewhere />
      <CodeOpener />
    </>
  );
  // An unrelated control had focus earlier, then lost it.
  const earlier = screen.getByRole('button', { name: 'Mira settings' });
  earlier.focus();
  earlier.blur();
  expect(document.activeElement).toBe(document.body);
  act(() => fromCode.open?.('mira'));
  await closeSettings();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: call.more_actions })
    )
  );
});
