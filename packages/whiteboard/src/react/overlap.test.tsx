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
      const scene = useRef<ExcalidrawElement[]>(
        props.initialData?.elements ?? []
      );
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
        <>
          {scene.current.some(
            (el) => el.id === 'original' && !el.isDeleted
          ) && (
            <button
              type="button"
              onClick={() => {
                scene.current = scene.current.map((el) =>
                  el.id === 'original'
                    ? { ...el, isDeleted: true, version: el.version + 1 }
                    : el
                );
                report();
              }}
            >
              Remove original as {actor}
            </button>
          )}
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
        </>
      );
    },
  };
});

const revision = (n: number) => new Date(n).toISOString();

it.each([
  { scenario: 'with live deltas', actors: ['A', 'B'], liveDeltas: true },
  {
    scenario: 'without live deltas',
    actors: ['A', 'B', 'C'],
    liveDeltas: false,
  },
  {
    scenario: 'after a legacy deletion by omission',
    actors: ['A', 'B'],
    liveDeltas: false,
    legacyWriter: 'A',
  },
])(
  'continues after overlapping edits by $actors $scenario',
  async ({ actors, liveDeltas, legacyWriter }) => {
    const hub = createMemoryTransportHub();
    let version = 1;
    const initialData = {
      elements: legacyWriter ? [makeElement('original')] : [],
    };
    let stored: WhiteboardSnapshot = initialData;
    const clients = actors.map((id) => {
      const transport = hub.createPeer();
      // Missing transient deltas force B and C to merge independently with the stored scene.
      if (!liveDeltas) transport.sendElementChanges = async () => {};
      const save = vi.fn<WhiteboardPersistence['save']>(
        async (snapshot, base) => {
          if (base?.revision !== revision(version))
            throw Object.assign(new Error('Conflict'), { status: 409 });
          stored = structuredClone(snapshot);
          if (id === legacyWriter) {
            stored.elements = stored.elements?.filter((el) => !el.isDeleted);
          }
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
              initialData={initialData}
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
      if (legacyWriter) {
        expect(
          screen.getByRole('button', { name: 'Remove original as B' })
        ).toBeTruthy();
        click('Remove original as ' + legacyWriter);
      }
      for (const id of actors) {
        click(id);
        await advance(300);
      }
      await advance(3000);
      if (legacyWriter) {
        const [writer, peer] = clients;
        expect(writer!.save.mock.calls[0]?.[0].elements).toContainEqual(
          expect.objectContaining({ id: 'original', isDeleted: true })
        );
        expect(peer!.save.mock.calls[0]?.[0].elements).toContainEqual(
          expect.objectContaining({ id: 'original', isDeleted: false })
        );
        expect(
          peer!.save.mock.calls[1]?.[0].elements?.map((el) => el.id).sort()
        ).toEqual(['A1', 'B1']);
      }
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
