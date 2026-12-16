import { registerDefaultAppBaseResolver } from '@tuturuuu/internal-api/client';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveLettinMediaUrl } from './media-url';

const MEDIA_PATH = '/api/v1/lettin/media/00000000-0000-4000-8000-000000000001';

let unregister: (() => void) | undefined;

afterEach(() => {
  unregister?.();
  unregister = undefined;
});

describe('resolveLettinMediaUrl', () => {
  it('keeps media paths unchanged when no mount resolver is registered', () => {
    expect(resolveLettinMediaUrl(MEDIA_PATH)).toBe(MEDIA_PATH);
  });

  it('prefixes mounted Lettin media paths through the registered lettin resolver', () => {
    unregister = registerDefaultAppBaseResolver((path) => `/lettin${path}`, {
      app: 'lettin',
    });
    expect(resolveLettinMediaUrl(MEDIA_PATH)).toBe(`/lettin${MEDIA_PATH}`);
  });

  it('ignores non-lettin resolvers and leaves external URLs untouched', () => {
    unregister = registerDefaultAppBaseResolver((path) => `/other${path}`, {
      app: 'tasks',
    });
    expect(resolveLettinMediaUrl(MEDIA_PATH)).toBe(MEDIA_PATH);
    expect(resolveLettinMediaUrl('https://cdn.example.com/art.png')).toBe(
      'https://cdn.example.com/art.png'
    );
  });
});
