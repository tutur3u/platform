import { describe, expect, it } from 'vitest';
import {
  asciiHeaderValue,
  requestWithAsciiHeaders,
} from '../worker-ascii-headers';

describe('ascii request headers', () => {
  it('folds the city names Workers otherwise warn on', () => {
    expect(asciiHeaderValue('Quận Bảy')).toBe('Quan Bay');
    expect(asciiHeaderValue('Thủ Dầu Một')).toBe('Thu Dau Mot');
    expect(asciiHeaderValue('Biên Hòa')).toBe('Bien Hoa');
    expect(asciiHeaderValue('Đà Nẵng')).toBe('Da Nang');
    expect(asciiHeaderValue('Thừa Thiên Huế Province')).toBe(
      'Thua Thien Hue Province'
    );
  });

  it('leaves an ASCII request untouched and rewrites only the bad values', async () => {
    const ascii = new Request('https://example.test/api', {
      headers: { 'x-request-id': 'abc' },
    });
    expect(requestWithAsciiHeaders(ascii)).toBe(ascii);

    const request = new Request('https://example.test/api', {
      method: 'POST',
      body: 'hello',
      headers: { 'x-request-id': 'abc' },
    });
    // Node rejects these city names at construction. Workers delivers them,
    // then its Node layer warns. The iterator stands in for that request.
    Object.defineProperty(request, 'headers', {
      configurable: true,
      value: [
        ['cf-ipcity', 'Quận Bảy'],
        ['x-middleware-request-cf-ipcity', 'Xuân Lộc'],
        ['x-request-id', 'abc'],
      ],
    });
    const sanitized = requestWithAsciiHeaders(request);
    expect(sanitized).not.toBe(request);
    expect(sanitized.headers.get('cf-ipcity')).toBe('Quan Bay');
    expect(sanitized.headers.get('x-middleware-request-cf-ipcity')).toBe(
      'Xuan Loc'
    );
    expect(sanitized.headers.get('x-request-id')).toBe('abc');
    expect(sanitized.url).toBe(request.url);
    expect(await sanitized.text()).toBe('hello');
    for (const value of sanitized.headers.values()) {
      expect(value).toMatch(/^[\t\u0020-\u007e]*$/u);
    }
  });
});
