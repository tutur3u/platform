import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MIND_DEFAULT_LABS_HREF,
  MindHostAdapterProvider,
  useMindHostAdapter,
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

vi.mock('next/link', () => ({
  default: ({ children, href }: { children?: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <img alt={alt} src={src} />
  ),
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));

function renderAdapter(value?: {
  basePath?: string;
  labsHref?: string;
  push?: (href: string) => void;
  theme?: 'light' | 'dark';
}) {
  return renderHook(() => useMindHostAdapter(), {
    wrapper: ({ children }) =>
      value ? (
        <MindHostAdapterProvider value={value}>
          {children}
        </MindHostAdapterProvider>
      ) : (
        children
      ),
  });
}

describe('useMindHostAdapter', () => {
  beforeEach(() => {
    push.mockReset();
    replace.mockReset();
    refresh.mockReset();
    routerAvailable = true;
  });

  it('uses the Next router when no provider is mounted', () => {
    const { result } = renderAdapter();

    result.current.push('/personal/boards/board-1');
    result.current.replace('/personal');
    result.current.refresh();

    expect(push).toHaveBeenCalledWith('/personal/boards/board-1');
    expect(replace).toHaveBeenCalledWith('/personal');
    expect(refresh).toHaveBeenCalledOnce();
    expect(result.current.theme).toBe('light');
    expect(result.current.labsHref).toBe(MIND_DEFAULT_LABS_HREF);
    expect(result.current.basePath).toBeUndefined();
  });

  it('uses the injected adapter when Next router is missing', () => {
    routerAvailable = false;
    const injectedPush = vi.fn();
    const { result } = renderAdapter({
      basePath: '/worlds/mind',
      labsHref: '/worlds/labs',
      push: injectedPush,
      theme: 'dark',
    });

    result.current.push('/worlds/mind/personal');

    expect(injectedPush).toHaveBeenCalledWith('/worlds/mind/personal');
    expect(push).not.toHaveBeenCalled();
    expect(result.current.basePath).toBe('/worlds/mind');
    expect(result.current.labsHref).toBe('/worlds/labs');
    expect(result.current.theme).toBe('dark');
  });
});
