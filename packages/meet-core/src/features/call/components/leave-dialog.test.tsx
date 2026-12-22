// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import parleyEn from '../../../../../../apps/parley/messages/en.json';
import parleyVi from '../../../../../../apps/parley/messages/vi.json';
import { LeaveDialog } from './leave-dialog';

afterEach(cleanup);

function show(locale: 'en' | 'vi', messages: typeof en, guest?: boolean) {
  const onLeave = vi.fn();
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <LeaveDialog
        open
        guest={guest}
        onOpenChange={vi.fn()}
        onLeave={onLeave}
        onEnd={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  return onLeave;
}

it.each([
  ['en', en, "If you come back, you'll need to ask to join again."],
  ['vi', viMessages, 'Nếu quay lại, bạn sẽ cần xin vào lại.'],
  ['en', parleyEn, "If you come back, you'll need to ask to join again."],
  ['vi', parleyVi, 'Nếu quay lại, bạn sẽ cần xin vào lại.'],
] as const)('tells a guest they will ask again (%s)', (locale, file, line) => {
  const messages = file as unknown as typeof en;
  const onLeave = show(locale, messages, true);
  const call = messages.meet.call;
  expect(screen.getByRole('dialog').textContent).toContain(line);
  expect(screen.queryByText(call.leave_choice_hint)).toBeNull();
  // A guest cannot end the meeting for everyone.
  expect(
    screen.queryByRole('button', { name: call.end_for_everyone })
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.leave }));
  expect(onLeave).toHaveBeenCalledOnce();
});

it("keeps the host's choice as it was", () => {
  const onLeave = show('en', en);
  const call = en.meet.call;
  expect(screen.getByText(call.leave_choice_hint)).toBeTruthy();
  expect(screen.queryByText(call.leave_guest_hint)).toBeNull();
  expect(
    screen.getByRole('button', { name: call.end_for_everyone })
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: call.leave_only }));
  expect(onLeave).toHaveBeenCalledOnce();
});
