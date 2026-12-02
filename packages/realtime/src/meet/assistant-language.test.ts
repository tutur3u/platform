import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEET_ASSISTANT_LANGUAGE,
  meetAssistantLanguageFromLocale,
  meetAssistantLanguageSchema,
  resolveMeetAssistantLanguage,
} from './assistant-language';
import { parseMeetRoomSettingsPatch } from './room-options';

describe('Mira meeting language', () => {
  it('maps app locales to supported meeting languages', () => {
    expect(meetAssistantLanguageFromLocale('vi')).toBe('vi-VN');
    expect(meetAssistantLanguageFromLocale('VI_vn')).toBe('vi-VN');
    expect(meetAssistantLanguageFromLocale('en-GB')).toBe('en-US');
    expect(meetAssistantLanguageFromLocale('zh-TW')).toBe('cmn-CN');
    expect(meetAssistantLanguageFromLocale('xx')).toBe(
      DEFAULT_MEET_ASSISTANT_LANGUAGE
    );
    expect(meetAssistantLanguageFromLocale(undefined)).toBe('en-US');
  });

  it('prefers the explicit room setting over the starter locale', () => {
    expect(resolveMeetAssistantLanguage('vi-VN', 'en')).toBe('vi-VN');
    expect(resolveMeetAssistantLanguage(undefined, 'vi')).toBe('vi-VN');
    expect(resolveMeetAssistantLanguage('klingon', 'vi')).toBe('vi-VN');
  });

  it('accepts only catalog languages in room settings', () => {
    expect(meetAssistantLanguageSchema.safeParse('ja-JP').success).toBe(true);
    expect(
      parseMeetRoomSettingsPatch(
        { assistantLanguage: 'vi-VN' },
        { shareNotes: true }
      ).data
    ).toEqual({ shareNotes: true, assistantLanguage: 'vi-VN' });
    expect(
      parseMeetRoomSettingsPatch({ assistantLanguage: 'vi' }).success
    ).toBe(false);
  });
});
