// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { PersonalChatComposer } from './personal-chat-composer';

afterEach(cleanup);

function renderComposer(props: { locked: boolean; blockedDraft?: boolean }) {
  const onSubmit = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PersonalChatComposer
        draft="What did we decide?"
        onDraft={vi.fn()}
        onSubmit={onSubmit}
        locked={props.locked}
        blockedDraft={props.blockedDraft ?? false}
      />
    </NextIntlClientProvider>
  );
  return {
    onSubmit,
    field: screen.getByRole('textbox', {
      name: messages.meet.call.personal_chat,
    }),
  };
}

it('sends with Enter when unlocked and keeps focus in the field', () => {
  const { onSubmit, field } = renderComposer({ locked: false });
  field.focus();
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(field);
});

it('never sends with Enter while locked or while the draft is blocked', () => {
  for (const props of [
    { locked: true },
    { locked: false, blockedDraft: true },
  ]) {
    const { onSubmit, field } = renderComposer(props);
    // Read-only, not disabled: the field keeps focus and still gets keys.
    expect(field.hasAttribute('disabled')).toBe(false);
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.submit(field.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
    cleanup();
  }
});
