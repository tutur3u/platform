import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import {
  appendChatUpload,
  chatUploadErrorKey,
  chatUploadsBlockSend,
  patchChatUpload,
  readyChatUploadIds,
  removeChatUpload,
  withoutSentChatUploads,
  type ChatUploadItem,
} from './chat-attachment-upload';

const uploading = (key: string): ChatUploadItem => ({
  key,
  name: `${key}.png`,
  size: 600 * 1024,
  contentType: 'image/png',
  status: 'uploading',
  progress: 0,
});

describe('chat upload state', () => {
  it('blocks send while an upload is in progress and releases ready ids', () => {
    const started = appendChatUpload([], uploading('a'));
    expect(chatUploadsBlockSend(started)).toBe(true);
    const ready = patchChatUpload(started, 'a', {
      status: 'ready',
      progress: 1,
      id: '44444444-4444-4444-8444-444444444444',
    });
    expect(chatUploadsBlockSend(ready)).toBe(false);
    expect(readyChatUploadIds(ready)).toEqual([
      '44444444-4444-4444-8444-444444444444',
    ]);
    expect(
      withoutSentChatUploads(ready, new Set(readyChatUploadIds(ready)))
    ).toEqual([]);
  });

  it('preserves files whose uploads finished after the message was submitted', () => {
    const sent = patchChatUpload([uploading('a')], 'a', {
      status: 'ready',
      id: 'sent-file',
    });
    const submittedIds = new Set(readyChatUploadIds(sent));
    const duringSend = patchChatUpload(
      appendChatUpload(sent, uploading('b')),
      'b',
      { status: 'ready', id: 'later-file' }
    );
    expect(
      readyChatUploadIds(withoutSentChatUploads(duringSend, submittedIds))
    ).toEqual(['later-file']);
  });

  it('keeps a failed item for retry and maps 413 away from a generic send error', () => {
    const failed = patchChatUpload([uploading('a')], 'a', {
      status: 'failed',
      errorKey: chatUploadErrorKey(
        new InternalApiError('too large', 413, 'file_too_large')
      ),
    });
    expect(failed[0]?.errorKey).toBe('file_too_large');
    expect(
      chatUploadErrorKey(new InternalApiError('type', 415, 'file_type'))
    ).toBe('file_type');
    expect(chatUploadErrorKey(new Error('offline'))).toBe('file_retry');
    expect(
      chatUploadErrorKey(new InternalApiError('edge', 403, 'edge_blocked'))
    ).toBe('file_blocked');
    expect(chatUploadErrorKey(new InternalApiError('join', 403))).toBe(
      'file_join'
    );
    expect(chatUploadsBlockSend(failed)).toBe(false);
    expect(readyChatUploadIds(failed)).toEqual([]);
    const retried = patchChatUpload(removeChatUpload(failed, 'missing'), 'a', {
      status: 'uploading',
      progress: 0.4,
      errorKey: undefined,
    });
    expect(retried[0]?.status).toBe('uploading');
    expect(chatUploadsBlockSend(retried)).toBe(true);
  });
});
