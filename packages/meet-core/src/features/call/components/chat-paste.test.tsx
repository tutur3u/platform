// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';

const uploads = vi.hoisted(() => ({
  upload: vi.fn(),
  discard: vi.fn(async () => undefined),
}));
const toasted = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock('@tuturuuu/internal-api', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tuturuuu/internal-api')>();
  return {
    ...actual,
    listMeetAssistantReviews: async () => [],
    discardMeetChatFile: uploads.discard,
    readMeetChatFile: vi.fn(),
    uploadMeetChatFile: uploads.upload,
  };
});
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: toasted }));
vi.mock('./assistant-workspace-picker', () => ({
  AssistantWorkspacePicker: () => null,
  isCurrentAssistantWorkspace: () => true,
  useAssistantWorkspaceSelection: () => ({
    allowed: true,
    value: 'personal',
    actor: null,
  }),
}));
vi.mock('./mira-profile', () => ({
  MiraAvatar: () => null,
  MiraProfile: () => null,
}));
vi.mock('./assistant-private-review', () => ({
  AssistantPrivateReview: () => null,
}));

import { ChatPanel } from './chat-panel';

const call = messages.meet.call;
const vietnamese = viMessages.meet.call;

beforeEach(() => {
  uploads.upload.mockReset().mockResolvedValue({
    id: '44444444-4444-4444-8444-444444444444',
    name: 'shot.png',
    size: 12,
    contentType: 'image/png',
  });
  toasted.error.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

function show(locale: 'en' | 'vi' = 'en') {
  const onSendChat = vi.fn(async () => ({ id: 'message-1' }));
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'vi' ? viMessages : messages}
      >
        <ChatPanel
          chat={[]}
          onSendChat={onSendChat}
          selfUserId="self"
          accountId="synthetic-account"
          meetingId="synthetic-meeting"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return onSendChat;
}

function file(name: string, type = 'image/png') {
  return new File([new Uint8Array([1, 2, 3])], name, { type });
}

function transfer(files: File[]) {
  return {
    files,
    types: ['Files'],
    getData: () => '',
  };
}

function pasteFiles(label: string, ...files: File[]) {
  fireEvent.paste(screen.getByRole('textbox', { name: label }), {
    clipboardData: transfer(files),
  });
}

it('uploads every file in one paste and a dropped file', async () => {
  show();
  pasteFiles(call.chat, file('one.png'), file('two.png'));
  fireEvent.drop(
    screen.getByRole('textbox', { name: call.chat }).closest('form')!,
    {
      dataTransfer: transfer([file('three.pdf', 'application/pdf')]),
    }
  );
  await waitFor(() => expect(uploads.upload).toHaveBeenCalledTimes(3));
  expect(await screen.findByText('one.png')).toBeTruthy();
  expect(screen.getByText('two.png')).toBeTruthy();
  expect(screen.getByText('three.pdf')).toBeTruthy();
});

it('shows the size error in English and Vietnamese instead of the generic send failure', async () => {
  uploads.upload.mockRejectedValue(
    new InternalApiError(
      'Files must be 25 MB or smaller',
      413,
      'file_too_large'
    )
  );
  show();
  pasteFiles(call.chat, file('big.png'));
  await waitFor(() =>
    expect(toasted.error).toHaveBeenCalledWith(call.file_too_large)
  );
  expect(toasted.error).not.toHaveBeenCalledWith(call.chat_send_failed);
  cleanup();
  toasted.error.mockClear();
  show('vi');
  pasteFiles(vietnamese.chat, file('big.png'));
  await waitFor(() =>
    expect(toasted.error).toHaveBeenCalledWith(vietnamese.file_too_large)
  );
  expect(toasted.error).not.toHaveBeenCalledWith(vietnamese.chat_send_failed);
});
