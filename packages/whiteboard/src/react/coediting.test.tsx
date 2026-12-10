import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { WhiteboardPersistence } from '../adapters';
import { makeElement } from '../testing/fixtures';
import { createMemoryTransportHub } from '../testing/memory-adapters';
import type { ExcalidrawElement } from '../types';
import { WhiteboardEditor } from './whiteboard-editor';

vi.mock('./excalidraw-canvas', async () => {
  const { useRef } = await import('react');
  return {
    default: (props: Record<string, any>) => {
      const scene = useRef<ExcalidrawElement[]>([]);
      const report = () =>
        props.onChange(scene.current, {
          scrollX: 0,
          scrollY: 0,
          zoom: { value: 1 },
        });
      props.excalidrawAPI({
        getSceneElements: () => scene.current,
        getSceneElementsIncludingDeleted: () => scene.current,
        getAppState: () => ({}),
        getFiles: () => ({}),
        updateScene: ({ elements }: { elements?: ExcalidrawElement[] }) => {
          if (elements) {
            scene.current = elements;
            report();
          }
        },
      });
      return (
        <button
          type="button"
          onClick={() => {
            scene.current = [...scene.current, makeElement(props.theme)];
            report();
          }}
        >
          {props.theme}
        </button>
      );
    },
  };
});
it('lets two mounted editors take turns without competing autosaves', async () => {
  const hub = createMemoryTransportHub();
  const revision = (n: number) => new Date(n).toISOString();
  let version = 1;
  function store() {
    return vi.fn<WhiteboardPersistence['save']>(async (_scene, base) => {
      if (base?.revision !== revision(version))
        throw Object.assign(new Error('Conflict'), { status: 409 });
      return { revision: revision(++version) };
    });
  }
  const a = store(),
    b = store();
  const mounted = render(
    <>
      <WhiteboardEditor
        theme="light"
        initialRevision={revision(1)}
        persistence={{ save: a }}
        collaboration={{
          transport: hub.createPeer(),
          user: { id: 'a', displayName: 'A' },
        }}
      />
      <WhiteboardEditor
        theme="dark"
        initialRevision={revision(1)}
        persistence={{ save: b }}
        collaboration={{
          transport: hub.createPeer(),
          user: { id: 'b', displayName: 'B' },
        }}
      />
    </>
  );
  try {
    await screen.findByRole('button', { name: 'dark' });
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'light' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'dark' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2200);
    });
    expect(b).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        elements: [
          expect.objectContaining({ id: 'light' }),
          expect.objectContaining({ id: 'dark' }),
        ],
      }),
      expect.objectContaining({ revision: revision(2) })
    );
    expect(a).toHaveBeenCalledTimes(1);
    expect(version).toBe(3);
  } finally {
    mounted.unmount();
    vi.useRealTimers();
  }
});
