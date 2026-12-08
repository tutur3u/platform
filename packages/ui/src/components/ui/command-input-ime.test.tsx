import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Command, CommandInput, CommandItem, CommandList } from './command';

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

  it('reports every update of a composition so parent searches stay live', () => {
    const { Harness, emitted } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    fireEvent.compositionStart(input);
    for (const step of ['h', 'ho', 'hoa', 'hoà']) {
      setDomValue(input, step);
      expect(input.value).toBe(step);
    }
    setDomValue(input, 'hoàng');
    fireEvent.compositionEnd(input);

    expect(input.value).toBe('hoàng');
    expect(emitted).toEqual(['h', 'ho', 'hoa', 'hoà', 'hoàng']);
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
    expect(emitted).toEqual(['x', 'xh', 'xho', 'xhoà']);
  });

  it('applies a reset that arrives during a composition once it ends', () => {
    const { Harness, controls } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    fireEvent.compositionStart(input);
    setDomValue(input, 'hoà');
    controls.reset('');

    expect(input.value).toBe('hoà');

    fireEvent.compositionEnd(input);

    expect(input.value).toBe('');
  });

  it('lets typing after a mid-composition reset win', () => {
    const { Harness, controls } = createHarness({ lag: false });
    render(<Harness />);
    const input = getInput();

    fireEvent.compositionStart(input);
    setDomValue(input, 'hoà');
    controls.reset('');
    setDomValue(input, 'hoàng');
    fireEvent.compositionEnd(input);

    expect(input.value).toBe('hoàng');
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

/**
 * Android keyboards such as Gboard keep every word in a composition: the
 * composition only ends on space, a suggestion tap or blur.
 */
function composeContinuously(input: HTMLInputElement, steps: string[]) {
  fireEvent.compositionStart(input);
  for (const step of steps) setDomValue(input, step);
}

const NAMES = ['Lan', 'Long', 'Hoàng'];

function ParentFilteredList() {
  const [query, setQuery] = useState('');
  const visible = NAMES.filter((name) =>
    name.toLowerCase().startsWith(query.toLowerCase())
  );
  return (
    <Command shouldFilter={false}>
      <CommandInput
        aria-label="Search"
        onValueChange={setQuery}
        value={query}
      />
      <CommandList>
        {visible.map((name) => (
          <CommandItem key={name} value={name}>
            {name}
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  );
}

describe('CommandInput default behaviour during a composition', () => {
  it('lets a parent-filtered list follow a Gboard word with no space or blur', () => {
    render(<ParentFilteredList />);
    const input = getInput();

    composeContinuously(input, ['L']);
    expect(screen.getByText('Lan')).toBeInTheDocument();
    expect(screen.getByText('Long')).toBeInTheDocument();
    expect(screen.queryByText('Hoàng')).not.toBeInTheDocument();

    setDomValue(input, 'La');
    expect(input.value).toBe('La');
    expect(screen.getByText('Lan')).toBeInTheDocument();
    expect(screen.queryByText('Long')).not.toBeInTheDocument();
  });
});

function CommittedHarness({
  onCommitted,
  onValue,
}: {
  onCommitted: (value: string) => void;
  onValue?: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  committedControls.reset = (next) => act(() => setValue(next));
  return (
    <Command shouldFilter={false}>
      <CommandInput
        aria-label="Search"
        onCommittedValueChange={onCommitted}
        onValueChange={(next) => {
          onValue?.(next);
          setValue(next);
        }}
        value={value}
      />
      <CommandList />
    </Command>
  );
}

const committedControls = { reset: (_next: string) => {} };

describe('CommandInput committed value (opt-in)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('commits changes outside a composition at once, UniKey rewrites included', () => {
    const committed = vi.fn();
    render(<CommittedHarness onCommitted={committed} />);
    const input = getInput();

    for (const step of ['h', 'ho', 'hoa', 'ho', 'hoà'])
      setDomValue(input, step);

    expect(input.value).toBe('hoà');
    expect(committed.mock.calls.map(([v]) => v)).toEqual([
      'h',
      'ho',
      'hoa',
      'ho',
      'hoà',
    ]);
  });

  it('commits a composition once, when it ends, while the parent still sees every update', () => {
    vi.useFakeTimers();
    const committed = vi.fn();
    const reported: string[] = [];
    render(
      <CommittedHarness
        onCommitted={committed}
        onValue={(v) => reported.push(v)}
      />
    );
    const input = getInput();

    composeContinuously(input, ['H', 'Ho', 'Hoa', 'Hoà', 'Hoàng']);
    expect(committed).not.toHaveBeenCalled();
    expect(reported).toEqual(['H', 'Ho', 'Hoa', 'Hoà', 'Hoàng']);

    fireEvent.compositionEnd(input);
    // Chrome sends one more input event with the committed text.
    setDomValue(input, 'Hoàng');
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(input.value).toBe('Hoàng');
    expect(committed.mock.calls).toEqual([['Hoàng']]);
  });

  it('commits a Gboard word after an idle pause with no space or blur', () => {
    vi.useFakeTimers();
    const committed = vi.fn();
    render(<CommittedHarness onCommitted={committed} />);
    const input = getInput();

    composeContinuously(input, ['L', 'La', 'Lan']);
    act(() => {
      vi.advanceTimersByTime(599);
    });
    expect(committed).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(committed.mock.calls).toEqual([['Lan']]);

    setDomValue(input, 'Lanh');
    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.compositionEnd(input);
    setDomValue(input, 'Lanh ');

    expect(committed.mock.calls).toEqual([['Lan'], ['Lanh'], ['Lanh ']]);
  });

  it('applies a parent clear during a composition and never commits the cleared text', () => {
    vi.useFakeTimers();
    const committed = vi.fn();
    render(<CommittedHarness onCommitted={committed} />);
    const input = getInput();

    composeContinuously(input, ['H', 'Ho']);
    committedControls.reset('');
    expect(input.value).toBe('Ho');

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(committed).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input);

    expect(input.value).toBe('');
    expect(committed).not.toHaveBeenCalled();
  });

  it('drops a pending idle commit when the input unmounts', () => {
    vi.useFakeTimers();
    const committed = vi.fn();
    const { unmount } = render(<CommittedHarness onCommitted={committed} />);

    composeContinuously(getInput(), ['H', 'Ho']);
    unmount();
    vi.advanceTimersByTime(2000);

    expect(committed).not.toHaveBeenCalled();
  });
});
