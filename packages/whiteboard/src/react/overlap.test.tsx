import { act, fireEvent, render, screen } from '@testing-library/react';
import { createContext, useContext } from 'react';
import { expect, it, vi } from 'vitest';
import type { WhiteboardPersistence } from '../adapters';
import { makeElement } from '../testing/fixtures';
import { createMemoryTransportHub } from '../testing/memory-adapters';
import type { ExcalidrawElement, WhiteboardSnapshot } from '../types';
import { WhiteboardEditor } from './whiteboard-editor';

const Actor = createContext('');

vi.mock('./excalidraw-canvas', async () => {
  const { useRef } = await import('react');
  return {
    default: (props: Record<string, any>) => {
      const scene = useRef<ExcalidrawElement[]>([]);
      const actor = useContext(Actor);
      const strokes = useRef(0);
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
            const element = makeElement(actor + ++strokes.current);
            scene.current = [
              ...scene.current,
              actor === 'B' && strokes.current === 1
                ? ({
                    ...element,
                    type: 'image',
                    fileId: 'ws/whiteboards/board/local.png',
                  } as ExcalidrawElement)
                : element,
            ];
            report();
          }}
        >
          {actor}
        </button>
      );
    },
  };
});

const revision = (n: number) => new Date(n).toISOString();

it.each([
  { actors: ['A', 'B'], liveDeltas: true },
  { actors: ['A', 'B', 'C'], liveDeltas: false },
])(
  'continues after overlapping edits by $actors (live deltas: $liveDeltas)',
  async ({ actors, liveDeltas }) => {
    const hub = createMemoryTransportHub();
    let version = 1;
    let stored: WhiteboardSnapshot = { elements: [] };
    const clients = actors.map((id) => {
      const transport = hub.createPeer();
      // Missing transient deltas force B and C to merge independently with the stored scene.
      if (!liveDeltas) transport.sendElementChanges = async () => {};
      const save = vi.fn<WhiteboardPersistence['save']>(
        async (snapshot, base) => {
          if (base?.revision !== revision(version))
            throw Object.assign(new Error('Conflict'), { status: 409 });
          stored = structuredClone(snapshot);
          return { revision: revision(++version) };
        }
      );
      const load = vi.fn(async () => ({
        snapshot: structuredClone(stored),
        revision: revision(version),
      }));
      return { id, save, load, transport };
    });
    const mounted = render(
      <>
        {clients.map(({ id, save, load, transport }) => (
          <Actor.Provider key={id} value={id}>
            <WhiteboardEditor
              theme="light"
              initialRevision={revision(1)}
              initialData={{ elements: [] }}
              persistence={{ save, load }}
              collaboration={{ transport, user: { id, displayName: id } }}
            />
          </Actor.Provider>
        ))}
      </>
    );
    const click = (id: string) =>
      fireEvent.click(screen.getByRole('button', { name: id }));
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    try {
      await screen.findByRole('button', { name: 'B' });
      vi.useFakeTimers();
      for (const id of actors) {
        click(id);
        await advance(300);
      }
      await advance(3000);
      expect(stored.elements?.map((el) => el.id).sort()).toEqual(
        actors.map((id) => id + '1')
      );
      for (const c of clients.slice(1)) {
        expect(c.load).toHaveBeenCalledTimes(1);
        expect(c.save).toHaveBeenCalledTimes(liveDeltas ? 1 : 2);
      }
      expect(stored.elements).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'B1',
            type: 'image',
            fileId: 'ws/whiteboards/board/local.png',
          }),
        ])
      );
      const before = version;
      click('B');
      await advance(3000);
      expect(version).toBe(before + 1);
      expect(stored.elements?.map((el) => el.id).sort()).toEqual(
        [...actors.map((id) => id + '1'), 'B2'].sort()
      );
    } finally {
      mounted.unmount();
      vi.useRealTimers();
    }
  }
);
