import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandBar } from './command-bar';

const state = vi.hoisted(() => ({ locale: 'en', shortcut: 'enter' }));

vi.mock('next-intl', () => ({
  useLocale: () => state.locale,
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/hooks/use-user-config', () => ({
  useUserConfig: () => ({ data: state.shortcut }),
}));

vi.mock('@tuturuuu/ui/popover', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return { Popover: Pass, PopoverContent: Pass, PopoverTrigger: Pass };
});

function renderBar() {
  const onCreateTask = vi.fn(async () => true);
  render(
    <CommandBar
      aiCreditsExhausted
      onClearDestination={vi.fn()}
      onCreateTask={onCreateTask}
      onGenerateAI={vi.fn(async () => true)}
      onOpenBoardSelector={vi.fn()}
      onValueChange={vi.fn()}
      selectedDestination={{ boardName: 'Board', listName: 'List' }}
      value="Task name"
    />
  );
  return { onCreateTask, input: screen.getByRole('textbox') };
}

describe('CommandBar', () => {
  beforeEach(() => {
    state.locale = 'en';
    state.shortcut = 'enter';
  });

  afterEach(() => vi.useRealTimers());

  it.each([
    ['en', 'Dec 5'],
    ['vi', '5 thg 12'],
  ])('shows the chosen due date in %s', (locale, label) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 5, 12));
    state.locale = locale;
    renderBar();

    fireEvent.click(screen.getByText('cmd_due_date'));
    fireEvent.click(screen.getByText('cmd_today'));

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it.each([
    ['a composing key', { isComposing: true }],
    ['key code 229', { keyCode: 229 }],
    ['a composing key with Ctrl', { ctrlKey: true, isComposing: true }],
  ])('keeps the text on Enter with %s', (_name, init) => {
    const { input, onCreateTask } = renderBar();

    // fireEvent returns false when the handler prevents the default action.
    expect(fireEvent.keyDown(input, { key: 'Enter', ...init })).toBe(true);
    expect(onCreateTask).not.toHaveBeenCalled();
  });

  it('submits on Enter after the word is confirmed', () => {
    const { input, onCreateTask } = renderBar();

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });

    expect(onCreateTask).toHaveBeenCalledTimes(1);
    expect(onCreateTask).toHaveBeenCalledWith('Task name', expect.anything());
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    'submits on Enter with %o when plain Enter adds a line',
    (modifier) => {
      state.shortcut = 'cmd_enter';
      const { input, onCreateTask } = renderBar();

      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onCreateTask).not.toHaveBeenCalled();

      fireEvent.keyDown(input, { key: 'Enter', ...modifier });
      expect(onCreateTask).toHaveBeenCalledTimes(1);
    }
  );
});
