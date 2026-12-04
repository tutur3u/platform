import { describe, expect, it } from 'vitest';
import { roomReplyLanguage } from './room-reply-language';

const ask = (prompt: string, extra: Record<string, unknown> = {}) => ({
  chat: [],
  prompt,
  ...extra,
});

describe('room Mira reply language', () => {
  it('answers in the room language over the question language', () => {
    expect(
      roomReplyLanguage(ask('What did we decide?', { roomLanguage: 'vi-VN' }))
    ).toBe('Vietnamese');
    expect(
      roomReplyLanguage(
        ask('Chúng ta đã quyết định gì?', { roomLanguage: 'en-US' }),
        'vi'
      )
    ).toBe('English');
  });

  it('keeps a proactive answer language ahead of the room language', () => {
    expect(
      roomReplyLanguage(
        ask('What did we decide?', {
          roomLanguage: 'vi-VN',
          proactive: { language: 'en' },
        })
      )
    ).toBe('English');
  });

  it('follows the conversation when no English or Vietnamese room language is set', () => {
    const detected = roomReplyLanguage(ask('Chúng ta đã quyết định gì?'));
    expect(
      roomReplyLanguage(
        ask('Chúng ta đã quyết định gì?', { roomLanguage: 'ja-JP' })
      )
    ).toBe(detected);
    expect(
      roomReplyLanguage(
        ask('Chúng ta đã quyết định gì?', { roomLanguage: 'nonsense' })
      )
    ).toBe(detected);
  });
});
