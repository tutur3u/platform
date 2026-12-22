import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LearnerAiChat } from './learner-ai-chat';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), send: vi.fn() }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/mounted-api', () => ({
  appApiPath: (path: string) => path,
  mountedFetch: mocks.fetch,
}));
vi.mock('@tuturuuu/ai/core', () => ({ DefaultChatTransport: vi.fn() }));
vi.mock('@tuturuuu/ai/react', () => ({
  useChat: () => ({
    messages: [],
    sendMessage: mocks.send,
    status: 'ready',
    stop: vi.fn(),
  }),
}));
vi.mock('./learner-ai-chat-panels', () => ({
  CoachSidebar: () => null,
  EmptyChat: () => null,
  MessageBubble: () => null,
  ThinkingIndicator: () => null,
}));

beforeEach(() => {
  mocks.send.mockReset();
  // The server confirms the chat id that the page asked for.
  mocks.fetch
    .mockReset()
    .mockImplementation(async (_url: string, init: { body: string }) =>
      Response.json({ id: JSON.parse(init.body).id })
    );
});
afterEach(cleanup);

function mount() {
  render(<LearnerAiChat wsId="center" />);
  const field = screen.getByPlaceholderText<HTMLTextAreaElement>(
    'aiChat.placeholder'
  );
  fireEvent.change(field, { target: { value: 'Xin chào' } });
  return field;
}

describe('LearnerAiChat Enter key', () => {
  it.each([
    { name: 'isComposing', keys: { isComposing: true } },
    { name: 'key code 229', keys: { keyCode: 229 } },
  ])('confirms a word without sending ($name)', async ({ keys }) => {
    const field = mount();

    // fireEvent returns false when the key press was blocked.
    expect(fireEvent.keyDown(field, { key: 'Enter', ...keys })).toBe(true);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(field.value).toBe('Xin chào');

    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
    await waitFor(() =>
      expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
        role: 'user',
        parts: [{ type: 'text', text: 'Xin chào' }],
      })
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('leaves Shift+Enter to add a line', () => {
    const field = mount();

    expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(
      true
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(field.value).toBe('Xin chào');
  });
});
