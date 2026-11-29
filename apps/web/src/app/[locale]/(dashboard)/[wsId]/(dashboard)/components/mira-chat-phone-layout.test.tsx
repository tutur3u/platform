// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ChatInputBar from './chat-input-bar';
import { MiraChatEmptyState } from './mira-chat-empty-state';
import { MiraChatHeader } from './mira-chat-header';

// Phone-first classes are the contract: below `sm` every control is a 44px
// target (`size-11`/`min-h-11`) and desktop sizes return from `sm` up.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('./mira-recent-chats', () => ({
  MiraRecentChats: () => <section aria-label="Recent" />,
}));
vi.mock('./mira-name-badge', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

const t = (key: string) => key;

describe('MiraChatHeader on phone', () => {
  it('keeps one row with New chat and an icon-only overflow', () => {
    const { container } = render(
      <MiraChatHeader
        hasMessages
        hotkeyLabels={{ export: '', fullscreen: '', newChat: '', viewOnly: '' }}
        onExportChat={vi.fn()}
        onNewConversation={vi.fn()}
        onToggleViewOnly={vi.fn()}
        t={t}
        viewOnly={false}
      />
    );
    const header = container.querySelector('[data-mira-chat-header]');
    expect(header?.className).not.toMatch(/(^|\s)flex-wrap/);
    const buttons = within(header as HTMLElement).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button.className).toContain('size-11');
    const overflowLabel = within(buttons[1]!).getByText('more_actions');
    expect(overflowLabel.className).toContain('hidden');
    expect(overflowLabel.className).toContain('sm:inline');
  });
});

describe('MiraChatEmptyState on phone', () => {
  it('shows one greeting line, one-line actions and recent chats', () => {
    const onQuickAction = vi.fn();
    render(
      <MiraChatEmptyState
        assistantName="Mira"
        greetingKey="good_evening"
        greetingT={t}
        onOpenChat={vi.fn()}
        onQuickAction={onQuickAction}
        t={t}
        userName="Thanh"
      />
    );
    expect(screen.getByText('good_evening, Thanh').className).toContain(
      'truncate'
    );
    expect(screen.getByRole('heading', { name: 'Mira' }).className).toMatch(
      /(^|\s)hidden(\s|$)/
    );
    const action = screen.getByRole('button', { name: /quick_tasks/ });
    expect(action.className).toContain('min-h-11');
    expect(screen.getByText('quick_tasks_desc').className).toMatch(
      /(^|\s)hidden(\s|$)/
    );
    fireEvent.click(action);
    expect(onQuickAction).toHaveBeenCalledWith('quick_tasks');
    expect(screen.getByRole('region', { name: 'Recent' })).toBeInTheDocument();
  });
});

describe('ChatInputBar on phone', () => {
  it('renders one row with the leading options and a 44px send', () => {
    const leading = vi.fn(() => <button type="button">options</button>);
    render(
      <ChatInputBar
        assistantName="Mira"
        input="hi"
        isStreaming={false}
        leading={leading}
        onFilesSelected={vi.fn()}
        onSubmit={vi.fn()}
        setInput={vi.fn()}
      />
    );
    expect(leading).toHaveBeenCalledWith(
      expect.objectContaining({ canAttach: true })
    );
    expect(
      screen.getByRole('button', { name: 'options' }).parentElement
    ).toHaveClass('sm:hidden');
    expect(screen.getByRole('button', { name: 'attach_files' })).toHaveClass(
      'max-sm:hidden'
    );
    expect(screen.getByRole('button', { name: 'send_message' })).toHaveClass(
      'size-11',
      'sm:size-9'
    );
    // 16px text keeps iOS from zooming the page when the field takes focus.
    expect(screen.getByRole('textbox')).toHaveClass('text-base', 'sm:text-sm');
  });

  it('withholds attachments from the options at the file limit', () => {
    const leading = vi.fn(() => null);
    const files = Array.from({ length: 5 }, (_, index) => ({
      id: String(index),
      file: new File(['x'], `${index}.txt`, { type: 'text/plain' }),
      status: 'uploaded' as const,
    }));
    render(
      <ChatInputBar
        assistantName="Mira"
        files={files as never}
        input=""
        isStreaming={false}
        leading={leading}
        onFilesSelected={vi.fn()}
        onSubmit={vi.fn()}
        setInput={vi.fn()}
      />
    );
    expect(leading).toHaveBeenCalledWith(
      expect.objectContaining({ canAttach: false })
    );
  });
});
