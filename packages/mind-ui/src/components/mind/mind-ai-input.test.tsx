import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MindAiInput } from './mind-ai-input';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

afterEach(cleanup);

function mount() {
  const onInputChange = vi.fn();
  const onSubmit = vi.fn();
  render(
    <MindAiInput
      files={[]}
      input="Xin chào"
      isBusy={false}
      onAddFiles={vi.fn()}
      onInputChange={onInputChange}
      onRemoveFile={vi.fn()}
      onSubmit={onSubmit}
    />
  );
  const field = screen.getByPlaceholderText('ai.placeholder');
  return { field, onInputChange, onSubmit };
}

describe('MindAiInput Enter key', () => {
  it.each([
    { name: 'isComposing', keys: { isComposing: true } },
    { name: 'key code 229', keys: { keyCode: 229 } },
  ])('confirms a word without sending ($name)', ({ keys }) => {
    const { field, onInputChange, onSubmit } = mount();

    // fireEvent returns false when the key press was blocked.
    expect(fireEvent.keyDown(field, { key: 'Enter', ...keys })).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onInputChange).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('leaves Shift+Enter to add a line', () => {
    const { field, onSubmit } = mount();

    expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(
      true
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
