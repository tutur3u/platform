import { describe, expect, it } from 'vitest';
import {
  MEET_CHAT_FILE_MAX_BYTES,
  MEET_CHAT_FILE_REQUEST_MAX_BYTES,
  formatChatFileSize,
  isMeetChatFileUpload,
  meetChatFileProxyLimit,
  rejectChatFile,
} from './chat-attachment-policy';

const meeting = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';

describe('chat attachment policy', () => {
  it('caps only the chat file POST and leaves room for multipart framing', () => {
    const path = `/api/meet-call/${meeting}/files`;
    expect(isMeetChatFileUpload('POST', path)).toBe(true);
    expect(isMeetChatFileUpload('GET', path)).toBe(false);
    expect(isMeetChatFileUpload('POST', `${path}/extra`)).toBe(false);
    expect(meetChatFileProxyLimit('POST', path)).toBe(
      MEET_CHAT_FILE_REQUEST_MAX_BYTES
    );
    expect(MEET_CHAT_FILE_REQUEST_MAX_BYTES).toBeGreaterThan(600 * 1024);
    expect(MEET_CHAT_FILE_REQUEST_MAX_BYTES).toBeGreaterThan(
      MEET_CHAT_FILE_MAX_BYTES
    );
    expect(meetChatFileProxyLimit('POST', '/api/meet-call/x/token')).toBe(
      undefined
    );
  });

  it('rejects size, count and type before an upload starts', () => {
    const png = { size: 600 * 1024, type: 'image/png' };
    expect(rejectChatFile(png, 0)).toBeNull();
    expect(
      rejectChatFile(
        { size: MEET_CHAT_FILE_MAX_BYTES + 1, type: 'image/png' },
        0
      )
    ).toBe('file_too_large');
    expect(rejectChatFile({ size: 0, type: 'image/png' }, 0)).toBe(
      'file_too_large'
    );
    expect(rejectChatFile(png, 5)).toBe('file_too_many');
    expect(
      rejectChatFile({ size: 12, type: 'application/x-msdownload' }, 0)
    ).toBe('file_type');
    expect(formatChatFileSize(600 * 1024)).toBe('600 KB');
  });
});
