import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIsMobile } from '../use-mobile';

describe('useIsMobile', () => {
  const MOBILE_BREAKPOINT = 768;
  let originalInnerWidth: number;
  let matchMediaMock: ReturnType<typeof vi.fn>;
  let addEventListenerMock: ReturnType<typeof vi.fn>;
  let removeEventListenerMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    addEventListenerMock = vi.fn();
    removeEventListenerMock = vi.fn();

    matchMediaMock = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: addEventListenerMock,
      removeEventListener: removeEventListenerMock,
      dispatchEvent: vi.fn(),
    }));

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: matchMediaMock,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      value: originalInnerWidth,
    });
    vi.restoreAllMocks();
  });

  describe('initial state', () => {
    it('should return false for width equal to breakpoint', () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        value: MOBILE_BREAKPOINT,
      });

      const { result } = renderHook(() => useIsMobile());

      expect(result.current).toBe(false);
    });

    it('should return true for width one less than breakpoint', () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        value: MOBILE_BREAKPOINT - 1,
      });

      const { result } = renderHook(() => useIsMobile());

      expect(result.current).toBe(true);
    });
  });

  describe('responsive behavior', () => {
    it('should update when window is resized to mobile', () => {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        value: 1024,
      });

      const { result } = renderHook(() => useIsMobile());

      expect(result.current).toBe(false);

      // Get the onChange handler
      const call = addEventListenerMock.mock.calls[0]!;
      const onChange = call[1] as () => void;

      // Simulate resize to mobile
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        value: 500,
      });

      act(() => {
        onChange();
      });

      expect(result.current).toBe(true);
    });
  });
});
