import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Command, CommandInput, CommandList } from './command';

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

/**
 * Parent that either commits each value at once or holds the commits back
 * until the test flushes them, as a debounced or deferred state owner does.
 */
function createHarness({ lag }: { lag: boolean }) {
  const emitted: string[] = [];
  const controls = {
    flush: (_count?: number) => {},
    reset: (_next: string) => {},
  };

  function Harness({
    onCompositionStart,
  }: {
    onCompositionStart?: () => void;
  }) {
    const [value, setValue] = useState('');
    const queueRef = useRef<string[]>([]);

    controls.flush = (count = Number.POSITIVE_INFINITY) => {
      act(() => {
        for (const next of queueRef.current.splice(0, count)) setValue(next);
      });
    };
    controls.reset = (next) => {
      act(() => setValue(next));
    };

    return (
      <Command shouldFilter={false}>
        <CommandInput
          aria-label="Search"
          onCompositionStart={onCompositionStart}
          onValueChange={(next) => {
            emitted.push(next);
            if (lag) queueRef.current.push(next);
            else setValue(next);
          }}
          value={value}
        />
        <CommandList />
      </Command>
    );
  }

  return { Harness, controls, emitted };
}

function getInput() {
  return screen.getByLabelText('Search') as HTMLInputElement;
}

/** Replaces the DOM value the way a native text insertion or deletion does. */
function setDomValue(input: HTMLInputElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

/**
 * UniKey Telex types "hoàng" as h, o, a, then rewrites the "a" with a
 * backspace and "à" when "f" arrives, with no composition events.
 */
const UNIKEY_HOANG_STEPS = ['h', 'ho', 'hoa', 'ho', 'hoà', 'hoàn', 'hoàng'];

describe('CommandInput with an input method that rewrites text', () => {
  it('keeps the exact text for a UniKey backspace-and-replace sequence', () => {
    const { Harness, emitted } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    for (const step of UNIKEY_HOANG_STEPS) {
      setDomValue(input, step);
      expect(input.value).toBe(step);
    }

    expect(emitted).toEqual(UNIKEY_HOANG_STEPS);
  });

  it('keeps the exact text while the parent commits values late', () => {
    const { Harness, controls, emitted } = createHarness({ lag: true });
    render(<Harness />);
    const input = getInput();

    for (const step of UNIKEY_HOANG_STEPS) {
      setDomValue(input, step);
      expect(input.value).toBe(step);
    }

    // Echoes of earlier keystrokes arrive one by one after typing moved on.
    for (let echoed = 0; echoed < UNIKEY_HOANG_STEPS.length; echoed += 1) {
      controls.flush(1);
      expect(input.value).toBe('hoàng');
    }

    expect(emitted).toEqual(UNIKEY_HOANG_STEPS);
  });

  it('keeps typing intact when late echoes arrive between keystrokes', () => {
    const { Harness, controls } = createHarness({ lag: true });
    render(<Harness />);
    const input = getInput();

    setDomValue(input, 'h');
    setDomValue(input, 'ho');
    controls.flush(1);
    expect(input.value).toBe('ho');
    setDomValue(input, 'hoa');
    controls.flush(1);
    expect(input.value).toBe('hoa');
    setDomValue(input, 'ho');
    setDomValue(input, 'hoà');
    controls.flush();
    expect(input.value).toBe('hoà');
  });

  it('reports a composition to the parent once, when it ends', () => {
    const { Harness, emitted } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    fireEvent.compositionStart(input);
    for (const step of ['h', 'ho', 'hoa', 'hoà', 'hoàng']) {
      setDomValue(input, step);
      expect(input.value).toBe(step);
    }
    expect(emitted).toEqual([]);

    fireEvent.compositionEnd(input);

    expect(input.value).toBe('hoàng');
    expect(emitted).toEqual(['hoàng']);
  });

  it('reports a composed word after text typed before it, without interim values', () => {
    const { Harness, emitted } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    setDomValue(input, 'Hoàng ');
    fireEvent.compositionStart(input);
    for (const step of ['Hoàng L', 'Hoàng Le', 'Hoàng Lê']) {
      setDomValue(input, step);
    }
    fireEvent.compositionEnd(input);
    // Chrome sends one more input event with the committed text.
    setDomValue(input, 'Hoàng Lê');

    expect(input.value).toBe('Hoàng Lê');
    expect(emitted).toEqual(['Hoàng ', 'Hoàng Lê']);
  });

  it('keeps composed text when the parent commits late', () => {
    const { Harness, controls, emitted } = createHarness({ lag: true });
    render(<Harness />);
    const input = getInput();

    setDomValue(input, 'x');
    fireEvent.compositionStart(input);
    setDomValue(input, 'xh');
    setDomValue(input, 'xho');
    controls.flush(1);
    expect(input.value).toBe('xho');
    controls.flush();
    expect(input.value).toBe('xho');

    setDomValue(input, 'xhoà');
    fireEvent.compositionEnd(input);
    controls.flush();

    expect(input.value).toBe('xhoà');
    expect(emitted).toEqual(['x', 'xhoà']);
  });

  it('applies a reset that arrives during a composition once it ends', () => {
    const { Harness, controls, emitted } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    setDomValue(input, 'x');
    fireEvent.compositionStart(input);
    setDomValue(input, 'xhoà');
    controls.reset('');

    expect(input.value).toBe('xhoà');

    fireEvent.compositionEnd(input);

    expect(input.value).toBe('');
    expect(emitted).toEqual(['x']);
  });

  it('lets typing after a mid-composition reset win', () => {
    const { Harness, controls } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    setDomValue(input, 'x');
    fireEvent.compositionStart(input);
    setDomValue(input, 'xhoà');
    controls.reset('');
    setDomValue(input, 'xhoàng');
    fireEvent.compositionEnd(input);

    expect(input.value).toBe('xhoàng');
  });

  it('ends a composition that never finishes when the input loses focus', () => {
    const { Harness, controls } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    fireEvent.compositionStart(input);
    setDomValue(input, 'hoà');
    fireEvent.blur(input);
    controls.reset('');

    expect(input.value).toBe('');
  });

  it('forwards composition handlers supplied by the caller', () => {
    const onCompositionStart = vi.fn();
    const { Harness } = createHarness({ lag: false });
    render(<Harness onCompositionStart={onCompositionStart} />);

    fireEvent.compositionStart(getInput());

    expect(onCompositionStart).toHaveBeenCalledTimes(1);
  });

  it('adopts a value reset by the parent after typing', () => {
    const { Harness, controls } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    setDomValue(input, 'hoàng');
    controls.reset('');

    expect(input.value).toBe('');

    setDomValue(input, 'a');
    expect(input.value).toBe('a');
  });

  it('stays uncontrolled when no value is supplied', () => {
    const onValueChange = vi.fn();
    render(
      <Command>
        <CommandInput aria-label="Search" onValueChange={onValueChange} />
        <CommandList />
      </Command>
    );
    const input = getInput();

    setDomValue(input, 'hoàng');

    expect(input.value).toBe('hoàng');
    expect(onValueChange).toHaveBeenLastCalledWith('hoàng');
  });
});
