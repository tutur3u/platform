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

  it('returns the same request when the geo headers are ASCII', () => {
    const request = new Request('https://example.test/api', {
      headers: { 'cf-ipcity': 'Belleville', 'x-request-id': 'abc' },
    });
    expect(requestWithAsciiHeaders(request)).toBe(request);
  });

  it('folds only the city and region headers and preserves the body', async () => {
    const request = new Request('https://example.test/api', {
      method: 'POST',
      body: 'hello',
      headers: {
        'cf-ipcity': 'Montréal',
        'cf-region': 'Québec',
        'x-middleware-request-cf-ipcity': 'Zürich',
        'x-middleware-request-cf-region': 'Île-de-France',
        'x-custom-name': 'café',
      },
    });
    const sanitized = requestWithAsciiHeaders(request);
    expect(sanitized).not.toBe(request);
    expect(sanitized.headers.get('cf-ipcity')).toBe('Montreal');
    expect(sanitized.headers.get('cf-region')).toBe('Quebec');
    expect(sanitized.headers.get('x-middleware-request-cf-ipcity')).toBe(
      'Zurich'
    );
    expect(sanitized.headers.get('x-middleware-request-cf-region')).toBe(
      'Ile-de-France'
    );
    expect(sanitized.headers.get('x-custom-name')).toBe('café');
    expect(request.headers.get('cf-ipcity')).toBe('Montréal');
    expect(sanitized.url).toBe(request.url);
    expect(await sanitized.text()).toBe('hello');
  });

  it('returns the same request when only unrelated headers are non-ASCII', () => {
    const request = new Request('https://example.test/api', {
      headers: { 'x-custom-name': 'café' },
    });
    expect(requestWithAsciiHeaders(request)).toBe(request);
    expect(request.headers.get('x-custom-name')).toBe('café');
  });

  it('keeps an ASCII placeholder when the geo name folds to whitespace', () => {
    const request = new Request('https://example.test/api', {
      headers: { 'cf-ipcity': 'Æ Æ' },
    });
    expect(requestWithAsciiHeaders(request).headers.get('cf-ipcity')).toBe(
      'unknown'
    );
  });

  it.each([
    { label: 'ASCII', value: 'a'.repeat(129) },
    { label: 'accented', value: 'é'.repeat(65) },
  ])(
    'replaces an oversized $label geo value with the placeholder',
    ({ value }) => {
      const request = new Request('https://example.test/api', {
        headers: { 'cf-ipcity': value },
      });
      expect(requestWithAsciiHeaders(request).headers.get('cf-ipcity')).toBe(
        'unknown'
      );
    }
  );

  it('keeps a geo value at the exact byte limit', () => {
    const boundary = 'a'.repeat(128);
    const request = new Request('https://example.test/api', {
      headers: { 'cf-ipcity': boundary, 'cf-region': 'é'.repeat(64) },
    });
    const headers = requestWithAsciiHeaders(request).headers;
    expect(headers.get('cf-ipcity')).toBe(boundary);
    expect(headers.get('cf-region')).toBe('e'.repeat(64));
  });

  it.each(['San\tJose', 'Qué\u0085bec'])(
    'replaces a geo value containing a control character',
    (value) => {
      const request = new Request('https://example.test/api', {
        headers: { 'cf-region': value, 'x-custom-name': value },
      });
      const headers = requestWithAsciiHeaders(request).headers;
      expect(headers.get('cf-region')).toBe('unknown');
      expect(headers.get('x-custom-name')).toBe(value);
    }
  );
});
