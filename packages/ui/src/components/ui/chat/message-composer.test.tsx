import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageComposer } from './message-composer';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

afterEach(cleanup);

function mount() {
  const onSend = vi.fn();
  render(
    <MessageComposer
      onCancelReply={vi.fn()}
      onSend={onSend}
      onUploadFile={vi.fn()}
    />
  );
  const field = screen.getByPlaceholderText<HTMLTextAreaElement>(
    'message_placeholder'
  );
  fireEvent.change(field, { target: { value: 'Xin chào' } });
  return { field, onSend };
}

describe('MessageComposer Enter key', () => {
  it.each([
    { name: 'isComposing', keys: { isComposing: true } },
    { name: 'key code 229', keys: { keyCode: 229 } },
  ])('confirms a word without sending ($name)', ({ keys }) => {
    const { field, onSend } = mount();

    // fireEvent returns false when the key press was blocked.
    expect(fireEvent.keyDown(field, { key: 'Enter', ...keys })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    expect(field.value).toBe('Xin chào');

    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
    expect(onSend).toHaveBeenCalledExactlyOnceWith({
      attachments: [],
      content: 'Xin chào',
    });
  });

  it('leaves Shift+Enter to add a line', () => {
    const { field, onSend } = mount();

    expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(
      true
    );
    expect(onSend).not.toHaveBeenCalled();
  });
});
