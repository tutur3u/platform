import { expect, it } from 'vitest';
import { meetRealtimeClientMessageSchema } from './messages';

const id = '44444444-4444-4444-8444-444444444444';
const second = '55555555-5555-4555-8555-555555555555';

it('round-trips chat attachment ids and rejects a sixth id', () => {
  const message = {
    type: 'chat.message' as const,
    body: 'Shared files',
    requestId: '66666666-6666-4666-8666-666666666666',
    attachmentIds: [id, second],
  };
  expect(meetRealtimeClientMessageSchema.parse(message)).toEqual(message);
  expect(
    meetRealtimeClientMessageSchema.safeParse({
      ...message,
      attachmentIds: [id, id, id, id, id, id],
    }).success
  ).toBe(false);
});
