import { afterEach, describe, expect, it, vi } from 'vitest';
import { InternalApiError } from './internal-api-error';

const json = vi.fn();
vi.mock('./client', () => ({
  encodePathSegment: (value: string) => encodeURIComponent(value),
  getInternalApiClient: () => ({ json }),
  resolveInternalApiUrl: (path: string) => `https://meet.example.test${path}`,
}));

const { uploadMeetChatFile } = await import('./meet-chat-upload');

const meetingId = '00000000-0000-4000-8000-000000000001';
const options = { clientUploadId: '11111111-1111-4111-8111-111111111111' };
const file = () =>
  new File([new Uint8Array([0, 1, 2, 255])], 'a.png', { type: 'image/png' });

function stubXhr(status: number, responseText: string) {
  class FakeXhr {
    status = status;
    responseText = responseText;
    upload = { onprogress: null };
    withCredentials = false;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    open() {}
    setRequestHeader() {}
    send() {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as InternalApiError;
  }
  throw new Error('expected a rejection');
}

afterEach(() => {
  vi.unstubAllGlobals();
  json.mockReset();
});

describe('uploadMeetChatFile edge blocks', () => {
  it('tags an HTML 403 from the edge as edge_blocked', async () => {
    stubXhr(403, '<!DOCTYPE html><title>Attention Required! | Cloudflare');
    const error = await rejection(
      uploadMeetChatFile(meetingId, file(), { ...options, onProgress() {} })
    );
    expect(error).toBeInstanceOf(InternalApiError);
    expect(error.status).toBe(403);
    expect(error.code).toBe('edge_blocked');
  });

  it('keeps a JSON 403 from Meet as the app refusal', async () => {
    stubXhr(403, JSON.stringify({ error: 'Invalid origin' }));
    const error = await rejection(
      uploadMeetChatFile(meetingId, file(), { ...options, onProgress() {} })
    );
    expect(error.status).toBe(403);
    expect(error.code).toBeUndefined();
    expect(error.message).toBe('Invalid origin');
  });

  it('tags a non-JSON 403 on the fetch path as edge_blocked', async () => {
    json.mockRejectedValueOnce(
      new InternalApiError('Internal API request failed: 403', 403)
    );
    const error = await rejection(
      uploadMeetChatFile(meetingId, file(), options)
    );
    expect(error.code).toBe('edge_blocked');

    json.mockRejectedValueOnce(
      new InternalApiError('Sign in to join', 403, 'file_join')
    );
    const appError = await rejection(
      uploadMeetChatFile(meetingId, file(), options)
    );
    expect(appError.code).toBe('file_join');
  });
});
