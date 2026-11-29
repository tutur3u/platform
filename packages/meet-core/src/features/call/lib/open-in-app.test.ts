import { describe, expect, it } from 'vitest';
import {
  browserOnlyUrl,
  hasNativeOptOut,
  meetAppLink,
  meetAppPlatform,
  parseOpenInChoice,
} from './open-in-app';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const url = (value: string) => new URL(value);

describe('Meet app links', () => {
  it('offers the app only on phones', () => {
    expect(meetAppPlatform(IPHONE)).toBe('ios');
    expect(meetAppPlatform(ANDROID)).toBe('android');
    expect(meetAppPlatform(DESKTOP)).toBeNull();
    expect(
      meetAppLink(url('https://meet.tuturuuu.com/r/abc123-def456'), DESKTOP)
    ).toBeNull();
  });

  it('opens the app by package on Android and falls back to the browser', () => {
    const link = meetAppLink(
      url('https://tuturuuu.com/meet/vi/r/abc123-def456'),
      ANDROID
    );
    expect(link?.platform).toBe('android');
    expect(link?.href).toBe(
      `intent://tuturuuu.com/meet/r/abc123-def456#Intent;scheme=https;package=com.tuturuuu.app.mobile;S.browser_fallback_url=${encodeURIComponent('https://tuturuuu.com/meet/vi/r/abc123-def456?native=0')};end`
    );
  });

  it('follows the universal link on iOS only across domains', () => {
    expect(
      meetAppLink(url('https://meet.tuturuuu.com/r/abc123-def456'), IPHONE)
        ?.href
    ).toBe('https://tuturuuu.com/meet/r/abc123-def456');
    // On the associated domain the system already chose the browser.
    expect(
      meetAppLink(url('https://tuturuuu.com/meet/r/abc123-def456'), IPHONE)
    ).toBeNull();
  });

  it('keeps opted-out links and other pages in the browser', () => {
    for (const query of [
      'native=0',
      'openInBrowser=1',
      'app=browser',
      'openInApp=false',
    ]) {
      const link = url(`https://meet.tuturuuu.com/r/abc123-def456?${query}`);
      expect(hasNativeOptOut(link)).toBe(true);
      expect(meetAppLink(link, ANDROID)).toBeNull();
    }
    expect(hasNativeOptOut(url('https://meet.tuturuuu.com/r/x?native=1'))).toBe(
      false
    );
    for (const path of [
      '/personal/meetings/5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
      '/r/%2Fbad',
      '/r/abc',
    ])
      expect(
        meetAppLink(url(`https://meet.tuturuuu.com${path}`), ANDROID)
      ).toBeNull();
  });

  it('marks the browser fallback without dropping the page query', () => {
    expect(
      browserOnlyUrl(url('https://meet.tuturuuu.com/r/abc123-def456?notes=1'))
    ).toBe('https://meet.tuturuuu.com/r/abc123-def456?notes=1&native=0');
    expect(parseOpenInChoice('app')).toBe('app');
    expect(parseOpenInChoice('elsewhere')).toBeNull();
  });
});
