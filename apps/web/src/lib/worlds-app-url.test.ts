import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getWorldsAppOrigin,
  getWorldsExploreUrl,
  getWorldsLabsUrl,
  getWorldsMindUrl,
  getWorldsStudioUrl,
  resolveWorldsConsolidationOrigin,
  resolveWorldsHiveRedirectUrl,
  WORLDS_HIVE_REDIRECT_PATH,
  WORLDS_LABS_PATH,
} from './worlds-app-url';

describe('worlds-app-url', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('WORLDS_CONSOLIDATION_URL', '');
    vi.stubEnv('NEXT_PUBLIC_WORLDS_APP_URL', '');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
    vi.stubEnv('PORTLESS_URL', '');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('resolves https://tuturuuu.com/worlds in production when worlds is mounted', () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks, worlds');
    expect(resolveWorldsConsolidationOrigin()).toBe(
      'https://tuturuuu.com/worlds'
    );
    expect(getWorldsAppOrigin()).toBe('https://tuturuuu.com/worlds');
  });

  it('honors WORLDS_CONSOLIDATION_URL and NEXT_PUBLIC_WORLDS_APP_URL when set', () => {
    vi.stubEnv('WORLDS_CONSOLIDATION_URL', 'https://tuturuuu.com/worlds/');
    expect(resolveWorldsConsolidationOrigin()).toBe(
      'https://tuturuuu.com/worlds'
    );

    vi.stubEnv('WORLDS_CONSOLIDATION_URL', '');
    vi.stubEnv('NEXT_PUBLIC_WORLDS_APP_URL', 'https://tuturuuu.com/worlds');
    expect(resolveWorldsConsolidationOrigin()).toBe(
      'https://tuturuuu.com/worlds'
    );
  });

  it('keeps consolidation closed when only general Worlds fallbacks are available', () => {
    expect(resolveWorldsConsolidationOrigin()).toBeNull();
    expect(getWorldsAppOrigin()).toBe('https://worlds.tuturuuu.com');

    vi.stubEnv('NODE_ENV', 'development');
    expect(resolveWorldsConsolidationOrigin()).toBeNull();
    expect(getWorldsAppOrigin()).toBe('https://tuturuuu.localhost/worlds');
  });

  it.each([
    'javascript:alert(1)',
    '//tuturuuu.com/worlds',
    'http://tuturuuu.com/worlds',
    'https://worlds.tuturuuu.com',
    'https://tuturuuu.com.evil.example/worlds',
    'https://tuturuuu.com@evil.example/worlds',
    'https://user:pass@tuturuuu.com/worlds',
    'https://tuturuuu.com:8443/worlds',
    'https://tuturuuu.com/login',
    'https://tuturuuu.com/worlds?next=https://evil.example',
    'https://tuturuuu.com/worlds#fragment',
    'http://localhost:7803/worlds',
  ])('rejects the production override %s', (candidate) => {
    vi.stubEnv('WORLDS_CONSOLIDATION_URL', candidate);
    vi.stubEnv('NEXT_PUBLIC_WORLDS_APP_URL', candidate);
    expect(resolveWorldsConsolidationOrigin()).toBeNull();
  });

  it('uses the active apex mount when an override is invalid', () => {
    vi.stubEnv('WORLDS_CONSOLIDATION_URL', 'https://evil.example');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
    expect(resolveWorldsConsolidationOrigin()).toBe(
      'https://tuturuuu.com/worlds'
    );
  });

  it.each([
    'http://localhost:7803/worlds',
    'https://tuturuuu.localhost/worlds',
  ])('allows the development override %s', (candidate) => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('WORLDS_CONSOLIDATION_URL', candidate);
    expect(resolveWorldsConsolidationOrigin()).toBe(candidate);
  });

  it('builds explore, mind, board, labs, and studio URLs under the Worlds base', () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');

    expect(getWorldsExploreUrl()).toBe('https://tuturuuu.com/worlds/explore');
    expect(getWorldsMindUrl('personal')).toBe(
      'https://tuturuuu.com/worlds/mind/personal'
    );
    expect(getWorldsMindUrl('personal', 'board-42')).toBe(
      'https://tuturuuu.com/worlds/mind/personal/boards/board-42'
    );
    expect(getWorldsLabsUrl()).toBe('https://tuturuuu.com/worlds/labs');
    expect(getWorldsLabsUrl('voxel?seed=7#run')).toBe(
      'https://tuturuuu.com/worlds/labs/voxel?seed=7#run'
    );
    expect(getWorldsLabsUrl('/labs/voxel/')).toBe(
      'https://tuturuuu.com/worlds/labs/voxel'
    );
    expect(getWorldsStudioUrl('personal')).toBe(
      'https://tuturuuu.com/worlds/studio/personal'
    );
  });

  it('keeps /worlds/labs canonical and maps legacy /worlds/hive paths to /worlds/labs', () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');

    expect(WORLDS_LABS_PATH).toBe('/labs');
    expect(WORLDS_HIVE_REDIRECT_PATH).toBe('/hive');
    expect(getWorldsLabsUrl('/hive')).toBe('https://tuturuuu.com/worlds/labs');
    expect(getWorldsLabsUrl('/hive/arena?mode=solo')).toBe(
      'https://tuturuuu.com/worlds/labs/arena?mode=solo'
    );
    expect(resolveWorldsHiveRedirectUrl()).toBe(
      'https://tuturuuu.com/worlds/labs'
    );
    expect(resolveWorldsHiveRedirectUrl('/arena')).toBe(
      'https://tuturuuu.com/worlds/labs/arena'
    );
  });

  it('rejects dot-segment traversal in Worlds URL helpers', () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');

    expect(() => getWorldsMindUrl('..')).toThrow();
    expect(() => getWorldsMindUrl('personal', '.')).toThrow();
    expect(() => getWorldsStudioUrl('..')).toThrow();
    expect(getWorldsLabsUrl('/labs/../../explore')).toBe(
      'https://tuturuuu.com/worlds/labs'
    );
    expect(getWorldsLabsUrl('/hive/%2e%2e/mind')).toBe(
      'https://tuturuuu.com/worlds/labs'
    );
    expect(getWorldsLabsUrl('//evil.example')).toBe(
      'https://tuturuuu.com/worlds/labs'
    );
  });
});
