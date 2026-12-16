import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MEET_BASE_PATH,
  meetBrowserPath,
  meetPathForRequest,
  PARLEY_BASE_PATH,
} from './meet-url';

const MEET_PATHS = [
  '/live-connect',
  '/meet-live-processor.js',
  '/meet-audio-processor.js',
  '/meet-self-audio-processor.js',
] as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('meetPathForRequest', () => {
  it.each(MEET_PATHS)('keeps Meet subdomain path %s byte-identical', (path) => {
    expect(
      meetPathForRequest(path, 'https://meet.tuturuuu.com/r/room-code')
    ).toBe(path);
    expect(meetPathForRequest(path, 'https://meet.tuturuuu.com/')).toBe(path);
  });

  it.each(MEET_PATHS)(
    'keeps Meet apex mount path %s byte-identical',
    (path) => {
      expect(MEET_BASE_PATH).toBe('/meet');
      expect(
        meetPathForRequest(path, 'https://tuturuuu.com/meet/r/room-code')
      ).toBe(`/meet${path}`);
      expect(meetPathForRequest(path, 'https://tuturuuu.com/meet')).toBe(
        `/meet${path}`
      );
    }
  );

  it.each(MEET_PATHS)(
    'resolves Parley subdomain and apex mount path %s accurately',
    (path) => {
      expect(PARLEY_BASE_PATH).toBe('/parley');
      expect(
        meetPathForRequest(path, 'https://parley.tuturuuu.com/r/room-code')
      ).toBe(path);
      expect(
        meetPathForRequest(path, 'https://tuturuuu.com/parley/r/room-code')
      ).toBe(`/parley${path}`);
      expect(meetPathForRequest(path, 'https://tuturuuu.com/parley')).toBe(
        `/parley${path}`
      );
    }
  );

  it('enforces segment boundaries and canonical origin', () => {
    expect(
      meetPathForRequest('/live-connect', 'https://tuturuuu.com/meet-together')
    ).toBe('/live-connect');
    expect(
      meetPathForRequest('/live-connect', 'https://tuturuuu.com/parley-lab')
    ).toBe('/live-connect');
    expect(
      meetPathForRequest('/live-connect', 'http://tuturuuu.com/parley/r/abc')
    ).toBe('/live-connect');
    expect(
      meetPathForRequest('/live-connect', 'https://evil.example/parley/r/abc')
    ).toBe('/live-connect');
  });
});

describe('meetBrowserPath', () => {
  it('prefixes Meet and Parley browser locations under tuturuuu.com', () => {
    vi.stubGlobal('location', { href: 'https://tuturuuu.com/meet/r/abc' });
    expect(meetBrowserPath('/live-connect')).toBe('/meet/live-connect');
    expect(meetBrowserPath('/meet-live-processor.js')).toBe(
      '/meet/meet-live-processor.js'
    );

    vi.stubGlobal('location', { href: 'https://tuturuuu.com/parley/r/abc' });
    expect(meetBrowserPath('/live-connect')).toBe('/parley/live-connect');
    expect(meetBrowserPath('/meet-live-processor.js')).toBe(
      '/parley/meet-live-processor.js'
    );

    vi.stubGlobal('location', { href: 'https://meet.tuturuuu.com/r/abc' });
    expect(meetBrowserPath('/live-connect')).toBe('/live-connect');

    vi.stubGlobal('location', { href: 'https://parley.tuturuuu.com/r/abc' });
    expect(meetBrowserPath('/live-connect')).toBe('/live-connect');
  });
});
