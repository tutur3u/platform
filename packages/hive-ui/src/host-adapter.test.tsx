import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HiveHostAdapterProvider,
  joinHiveApiPath,
  normalizeHiveLocalPath,
  useHiveHostAdapter,
} from './host-adapter';

const push = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();
let routerAvailable = true;

vi.mock('next/navigation', () => ({
  useRouter: () => {
    if (!routerAvailable) {
      throw new Error('invariant expected app router to be mounted');
    }
    return { push, refresh, replace };
  },
}));

vi.mock('./config', () => ({
  resolveHiveRealtimeUrl: () => 'wss://hive.example/realtime',
}));

function renderAdapter(value?: {
  apiBasePath?: string;
  push?: (href: string) => void;
  realtimeUrl?: string;
  replace?: (href: string) => void;
}) {
  return renderHook(() => useHiveHostAdapter(), {
    wrapper: ({ children }) =>
      value ? (
        <HiveHostAdapterProvider value={value}>
          {children}
        </HiveHostAdapterProvider>
      ) : (
        children
      ),
  });
}

describe('useHiveHostAdapter', () => {
  beforeEach(() => {
    push.mockReset();
    replace.mockReset();
    refresh.mockReset();
    routerAvailable = true;
  });

  it('keeps the Next router and root API paths by default', () => {
    const { result } = renderAdapter();

    result.current.push('/hive');
    result.current.replace('/');
    result.current.refresh();

    expect(push).toHaveBeenCalledWith('/hive');
    expect(replace).toHaveBeenCalledWith('/');
    expect(refresh).toHaveBeenCalledOnce();
    expect(result.current.apiBasePath).toBe('');
    expect(result.current.realtimeUrl).toBe('wss://hive.example/realtime');
    expect(
      joinHiveApiPath(result.current.apiBasePath, '/api/auth/logout')
    ).toBe('/api/auth/logout');
  });

  it('uses injected navigation when Next router is missing', () => {
    routerAvailable = false;
    const injectedReplace = vi.fn();
    const { result } = renderAdapter({
      apiBasePath: '/worlds/',
      realtimeUrl: 'wss://worlds.example/realtime',
      replace: injectedReplace,
    });

    result.current.replace('/worlds/hive');

    expect(injectedReplace).toHaveBeenCalledWith('/worlds/hive');
    expect(replace).not.toHaveBeenCalled();
    expect(result.current.realtimeUrl).toBe('wss://worlds.example/realtime');
    expect(
      joinHiveApiPath(result.current.apiBasePath, '/api/auth/logout')
    ).toBe('/worlds/api/auth/logout');
  });

  it('sanitizes malicious apiBasePath and local redirect paths', () => {
    expect(joinHiveApiPath('worlds', '/api/auth/logout')).toBe(
      '/worlds/api/auth/logout'
    );
    expect(joinHiveApiPath('///', '/api/auth/logout')).toBe('/api/auth/logout');
    for (const malicious of [
      '//evil.com',
      '///evil.com',
      'https://evil.com',
      'javascript:alert(1)',
      '/worlds/../admin',
      '/worlds\\evil',
    ]) {
      expect(joinHiveApiPath(malicious, '/api/auth/logout')).toBe(
        '/api/auth/logout'
      );
      expect(normalizeHiveLocalPath(malicious, '/')).toBe('/');
    }
  });
});
