import { act, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElement } from '../testing/fixtures';
import {
  createMemoryAssets,
  createMemoryPersistence,
  createMemoryTransportHub,
} from '../testing/memory-adapters';
import type { WhiteboardEditorHandle } from './notices';

const canvas = vi.hoisted(() => ({
  props: null as null | Record<string, any>,
  api: {
    getSceneElements: vi.fn(() => [] as unknown[]),
    getSceneElementsIncludingDeleted: vi.fn(() => [] as unknown[]),
    getAppState: vi.fn(() => ({ viewBackgroundColor: '#fff', gridSize: null })),
    getFiles: vi.fn(() => ({})),
    updateScene: vi.fn(),
    addFiles: vi.fn(),
  },
}));

vi.mock('./excalidraw-canvas', () => ({
  default: (props: Record<string, any>) => {
    canvas.props = props;
    props.excalidrawAPI(canvas.api);
    return <div data-testid="canvas" />;
  },
}));

const { WhiteboardEditor } = await import('./whiteboard-editor');

describe('WhiteboardEditor', () => {
  beforeEach(() => {
    canvas.props = null;
    vi.clearAllMocks();
    canvas.api.getSceneElements.mockReturnValue([]);
    canvas.api.getSceneElementsIncludingDeleted.mockImplementation(() =>
      canvas.api.getSceneElements()
    );
  });
  afterEach(() => vi.useRealTimers());

  it('lazy-loads the canvas after mount and forwards theme and view mode', async () => {
    render(<WhiteboardEditor theme="dark" readOnly fallback={<i>wait</i>} />);

    expect(await screen.findByTestId('canvas')).toBeTruthy();
    expect(canvas.props).toMatchObject({
      theme: 'dark',
      langCode: 'en',
      viewModeEnabled: true,
      isCollaborating: false,
    });
  });

  it('switches the canvas language with the host locale', async () => {
    const { rerender } = render(<WhiteboardEditor theme="light" locale="vi" />);
    await screen.findByTestId('canvas');
    expect(canvas.props?.langCode).toBe('vi-VN');
    rerender(<WhiteboardEditor theme="light" locale="en" />);
    expect(canvas.props?.langCode).toBe('en');
  });

  it('offers image uploads only when assets are injected', async () => {
    const { rerender } = render(<WhiteboardEditor theme="light" />);
    await screen.findByTestId('canvas');
    expect(canvas.props?.generateIdForFile).toBeUndefined();

    rerender(<WhiteboardEditor theme="light" assets={createMemoryAssets()} />);
    await screen.findByTestId('canvas');
    expect(
      await canvas.props?.generateIdForFile(new File(['x'], 'a.png'))
    ).toMatch(/a\.png$/);
  });

  it('aborts pending image lookup and upload when the editor unmounts', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const pending = (_value: unknown, signal?: AbortSignal) => {
      signals.push(signal);
      return new Promise<string>(() => {});
    };
    const { unmount } = render(
      <WhiteboardEditor
        theme="light"
        assets={{ upload: pending, resolveUrl: pending }}
      />
    );
    await screen.findByTestId('canvas');
    act(() => {
      canvas.props?.onChange(
        [{ ...makeElement('image'), type: 'image', fileId: 'photo' }],
        { selectedElementIds: {} }
      );
      void canvas.props?.generateIdForFile(new File(['x'], 'photo.png'));
    });
    unmount();
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
  });
  it('auto-saves changed elements through the persistence adapter', async () => {
    const persistence = createMemoryPersistence();
    const save = vi.spyOn(persistence, 'save');
    const onChange = vi.fn();
    const element = makeElement('a');
    canvas.api.getSceneElements.mockReturnValue([element]);

    render(
      <WhiteboardEditor
        theme="light"
        persistence={persistence}
        onChange={onChange}
        autoSaveDebounceMs={20}
      />
    );
    await screen.findByTestId('canvas');

    vi.useFakeTimers();
    act(() => {
      canvas.props?.onChange([element], {
        scrollX: 0,
        scrollY: 0,
        zoom: { value: 1 },
      });
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30);
    });

    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      elements: [{ id: 'a' }],
      appState: { viewBackgroundColor: '#fff' },
    });
  });

  it('saves immediately through the imperative handle and reports status', async () => {
    const persistence = createMemoryPersistence();
    const save = vi.spyOn(persistence, 'save');
    const ref = createRef<WhiteboardEditorHandle>();
    const onStatusChange = vi.fn();

    render(
      <WhiteboardEditor
        ref={ref}
        theme="light"
        persistence={persistence}
        onStatusChange={onStatusChange}
      />
    );
    await screen.findByTestId('canvas');

    await act(async () => {
      await ref.current?.save();
    });

    expect(save).toHaveBeenCalledOnce();
    expect(onStatusChange).toHaveBeenLastCalledWith({
      syncStatus: 'synced',
      lastSyncError: null,
      isConnected: false,
      isStopped: false,
    });
  });

  it('raises a save-failed notice with a working retry', async () => {
    const persistence = createMemoryPersistence();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const save = vi
      .spyOn(persistence, 'save')
      .mockRejectedValueOnce(new Error('nope'));
    const onNotify = vi.fn();
    const ref = createRef<WhiteboardEditorHandle>();

    render(
      <WhiteboardEditor
        ref={ref}
        theme="light"
        persistence={persistence}
        onNotify={onNotify}
      />
    );
    await screen.findByTestId('canvas');

    await act(async () => {
      await ref.current?.save();
    });

    const notice = onNotify.mock.calls[0]?.[0];
    expect(notice).toMatchObject({ kind: 'save-failed', message: 'nope' });

    await act(async () => {
      notice.retry();
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('freezes only after the reconciled write also conflicts and retains the editable scene until reload', async () => {
    const local = [makeElement('local')];
    canvas.api.getSceneElements.mockReturnValue(local);
    canvas.api.getSceneElementsIncludingDeleted.mockReturnValue(local);
    const save = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('Conflict'), { status: 409 }));
    const ref = createRef<WhiteboardEditorHandle>();
    const onStatusChange = vi.fn();
    render(
      <WhiteboardEditor
        ref={ref}
        theme="light"
        persistence={{
          save,
          load: async () => ({ revision: 'r2', snapshot: { elements: [] } }),
        }}
        collaboration={{
          user: { id: 'editor', displayName: 'Editor' },
          transport: createMemoryTransportHub().createPeer(),
        }}
        initialRevision="r1"
        onStatusChange={onStatusChange}
      />
    );
    await screen.findByTestId('canvas');
    await act(async () => {
      await ref.current?.save();
      await ref.current?.save();
    });
    expect(save.mock.calls.map(([, opts]) => opts.revision)).toEqual([
      'r1',
      'r2',
    ]);
    expect(save.mock.calls[0]?.[1]).toMatchObject({ revision: 'r1' });
    expect(onStatusChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ syncStatus: 'conflict', isConnected: false })
    );
  });
  it('applies a newer stored snapshot while nothing is unsaved, once per revision', async () => {
    const stored = {
      snapshot: { elements: [makeElement('remote')] },
      revision: 'r1',
    };

    const { rerender } = render(<WhiteboardEditor theme="light" />);
    await screen.findByTestId('canvas');
    rerender(<WhiteboardEditor theme="light" storedSnapshot={stored} />);

    await vi.waitFor(() =>
      expect(canvas.api.updateScene).toHaveBeenCalledWith({
        elements: [expect.objectContaining({ id: 'remote' })],
      })
    );

    canvas.api.updateScene.mockClear();
    rerender(<WhiteboardEditor theme="light" storedSnapshot={{ ...stored }} />);
    expect(canvas.api.updateScene).not.toHaveBeenCalled();

    rerender(
      <WhiteboardEditor
        theme="light"
        storedSnapshot={{ ...stored, revision: 'r2' }}
      />
    );
    await vi.waitFor(() => expect(canvas.api.updateScene).toHaveBeenCalled());
  });

  it('holds a stored snapshot back while there are unsaved local edits', async () => {
    const persistence = createMemoryPersistence();
    const element = makeElement('mine');
    canvas.api.getSceneElements.mockReturnValue([element]);
    const stored = {
      snapshot: { elements: [makeElement('remote')] },
      revision: 'r1',
    };

    const { rerender } = render(
      <WhiteboardEditor
        theme="light"
        persistence={persistence}
        autoSaveDebounceMs={60_000}
      />
    );
    await screen.findByTestId('canvas');

    act(() => {
      canvas.props?.onChange([element], {
        scrollX: 0,
        scrollY: 0,
        zoom: { value: 1 },
      });
    });
    rerender(
      <WhiteboardEditor
        theme="light"
        persistence={persistence}
        autoSaveDebounceMs={60_000}
        storedSnapshot={stored}
      />
    );

    expect(canvas.api.updateScene).not.toHaveBeenCalledWith({
      elements: [expect.objectContaining({ id: 'remote' })],
    });
  });

  it('never loads on its own, even when the adapter can', async () => {
    const persistence = createMemoryPersistence();
    const load = vi.spyOn(persistence, 'load');

    render(<WhiteboardEditor theme="light" persistence={persistence} />);
    await screen.findByTestId('canvas');
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));

    expect(load).not.toHaveBeenCalled();
  });

  // Excalidraw 0.18 repairs out-of-order indices on the elements it is handed;
  // a later version may store repaired copies instead. Neither is sent.
  it.each([
    ['in place', false],
    ['on copies', true],
  ])(
    'never sends the index repairs Excalidraw makes %s while applying a remote batch',
    async (_mode, copies) => {
      const sent: unknown[] = [];
      let handlers: any = null;
      const transport = {
        connect: (next: any) => {
          handlers = next;
          next.onStatus('connected');
          return () => {};
        },
        sendElementChanges: vi.fn(async (batch: unknown) => {
          sent.push(batch);
        }),
        sendCursor: async () => {},
        sendSelection: async () => {},
      };
      const local = { ...makeElement('local'), index: 'a1' };
      let scene: any[] = [local];
      canvas.api.getSceneElements.mockImplementation(() => scene);
      canvas.api.getSceneElementsIncludingDeleted.mockImplementation(
        () => scene
      );
      // Excalidraw re-indexes out-of-order elements and bumps them.
      canvas.api.updateScene.mockImplementation(({ elements }: any) => {
        if (!elements) return;
        let previous = '';
        scene = elements.map((element: any) => {
          let next = element;
          if (element.index <= previous) {
            next = copies ? { ...element } : element;
            next.index = `${previous}V`;
            next.version += 1;
            next.versionNonce += 1;
          }
          previous = next.index;
          return next;
        });
      });
      const user = { id: 'me', displayName: 'Me' };

      render(
        <WhiteboardEditor theme="light" collaboration={{ transport, user }} />
      );
      await screen.findByTestId('canvas');
      await vi.waitFor(() => expect(handlers).not.toBeNull());

      vi.useFakeTimers();
      const state = { scrollX: 0, scrollY: 0, zoom: { value: 1 } };
      act(() => canvas.props?.onChange(scene, state));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      sent.length = 0;

      act(() => {
        handlers.onElementChanges({
          senderId: 'peer',
          timestamp: 1,
          changes: [
            {
              type: 'insert',
              element: { ...makeElement('early'), index: 'a0' },
            },
            {
              type: 'insert',
              element: { ...makeElement('same'), index: 'a1' },
            },
          ],
        });
      });
      // Ordered by index, with the tie broken by id; only `same` needed a repair.
      expect(scene.map((element) => element.id)).toEqual([
        'early',
        'local',
        'same',
      ]);
      expect(scene.find((element) => element.id === 'same')).toMatchObject({
        index: 'a1V',
        version: 2,
      });
      act(() => canvas.props?.onChange(scene, state));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(sent).toEqual([]);

      // A real local edit still goes out.
      scene = scene.map((element) =>
        element.id === 'local' ? { ...element, version: 9, x: 5 } : element
      );
      act(() => canvas.props?.onChange(scene, state));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(sent).toHaveLength(1);
      expect((sent[0] as any).changes.map((c: any) => c.element.id)).toEqual([
        'local',
      ]);
      canvas.api.getSceneElements.mockImplementation(() => []);
      canvas.api.getSceneElementsIncludingDeleted.mockImplementation(() => []);
      canvas.api.updateScene.mockImplementation(() => {});
    }
  );

  it('restores the remembered viewport', async () => {
    const storage = {
      getItem: vi.fn(() => '{"scrollX":5,"scrollY":6,"zoom":{"value":2}}'),
      setItem: vi.fn(),
    };

    render(
      <WhiteboardEditor
        theme="light"
        viewportStorageKey="k"
        viewportStorage={storage}
        initialData={{ elements: [] }}
      />
    );
    await screen.findByTestId('canvas');

    expect(storage.getItem).toHaveBeenCalledWith('k');
    expect(canvas.props?.initialData.appState).toMatchObject({
      scrollX: 5,
      scrollY: 6,
      zoom: { value: 2 },
    });
  });
});
