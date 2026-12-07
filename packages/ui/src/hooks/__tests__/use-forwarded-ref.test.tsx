import { cleanup, render } from '@testing-library/react';
import React, { forwardRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useForwardedRef } from '../use-forwarded-ref';

// Clean up after each test
afterEach(() => {
  cleanup();
});

describe('useForwardedRef', () => {
  // Test component that uses the hook
  const TestComponent = forwardRef<HTMLDivElement, { testId?: string }>(
    function TestComponent({ testId = 'test-div' }, ref) {
      const innerRef = useForwardedRef(ref);
      return <div ref={innerRef} data-testid={testId} />;
    }
  );

  describe('with object ref', () => {
    it('should sync object ref with inner ref', () => {
      const objectRef = React.createRef<HTMLDivElement>();

      render(<TestComponent ref={objectRef} />);

      expect(objectRef.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe('with callback ref', () => {
    it('should call callback ref with element', () => {
      const callbackRef = vi.fn();

      render(<TestComponent ref={callbackRef} />);

      expect(callbackRef).toHaveBeenCalledWith(expect.any(HTMLDivElement));
    });
  });
});
