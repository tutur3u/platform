import { createRef } from 'react';
import type { WhiteboardEditorHandle } from './notices';
import type {
  WhiteboardPersistence,
  WhiteboardTransportHandlers,
} from '../adapters';
import type { ExcalidrawElement } from '../types';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeElement } from '../testing/fixtures';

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

const view = { scrollX: 0, scrollY: 0, zoom: { value: 1 } };
const first = '2026-01-01T00:00:00.000Z';
const second = '2026-01-01T00:00:00.001Z';
const third = '2026-01-01T00:00:00.002Z';

async function openReceiver(load?: WhiteboardPersistence['load']) {
  let scene: ExcalidrawElement[] = [];
  let handlers!: WhiteboardTransportHandlers;
  let server = first;
  const save = vi.fn(
    async (
      _snapshot: unknown,
      base?: { revision: string | null; signal?: AbortSignal }
    ) => {
      if (base?.revision !== server)
        throw Object.assign(new Error('Conflict'), { status: 409 });
      server = third;
      return { revision: server };
    }
  );
  const rename = vi.fn(
    async (_title: string, base: { revision: string | null }) => {
      expect(base.revision).toBe(first);
      server = second;
      return { revision: server };
    }
  );
  const transport = {
    connect(next: WhiteboardTransportHandlers) {
      handlers = next;
      next.onStatus('connected');
      return () => {};
    },
    sendCommit: vi.fn(async () => {}),
    sendElementChanges: vi.fn(async () => {}),
    sendCursor: vi.fn(async () => {}),
    sendSelection: vi.fn(async () => {}),
  };
  canvas.api.getSceneElements.mockImplementation(() => scene);
  canvas.api.getSceneElementsIncludingDeleted.mockImplementation(() => scene);
  canvas.api.updateScene.mockImplementation(({ elements }: any) => {
    if (elements) {
      scene = elements;
      canvas.props?.onChange(scene, view);
    }
  });
  const status = vi.fn();
  const editor = createRef<WhiteboardEditorHandle>();
  const { unmount } = render(
    <WhiteboardEditor
      ref={editor}
      theme="light"
      persistence={{ save, rename, load }}
      initialRevision={first}
      autoSaveDebounceMs={20}
      onStatusChange={status}
      collaboration={{ transport, user: { id: 'B', displayName: 'B' } }}
    />
  );
  await screen.findByTestId('canvas');
  vi.useFakeTimers();
  const changed = () => act(() => canvas.props?.onChange(scene, view));
  const advance = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
  return {
    unmount,
    handlers,
    transport,
    editor,
    save,
    rename,
    status,
    advance,
    changed,
    local() {
      scene = [
        ...scene,
        { ...makeElement('fromB'), index: 'a1' } as ExcalidrawElement,
      ];
      changed();
    },
    peerSave() {
      server = second;
    },
  };
}

describe('whiteboard revision handoff', () => {
  afterEach(() => vi.useRealTimers());
  it('applies a peer edit without echo-saving, then uses its committed revision for the next local edit', async () => {
    const b = await openReceiver();
    const element = {
      ...makeElement('fromA'),
      index: 'a0',
    } as ExcalidrawElement;
    act(() =>
      b.handlers.onElementChanges({
        senderId: 'A',
        timestamp: 1,
        changes: [{ type: 'insert', element }],
      })
    );
    b.changed();
    await b.advance();
    expect(b.save).not.toHaveBeenCalled();
    b.peerSave();
    act(() =>
      b.handlers.onCommit?.({
        kind: 'scene',
        baseRevision: first,
        revision: second,
        snapshot: { elements: [element] },
      })
    );
    b.changed();
    await b.advance();
    expect(b.save).not.toHaveBeenCalled();
    b.local();
    await b.advance();
    expect(b.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        elements: [
          expect.objectContaining({ id: 'fromA' }),
          expect.objectContaining({ id: 'fromB' }),
        ],
      }),
      expect.objectContaining({ revision: second })
    );
    expect(b.transport.sendCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'scene',
        baseRevision: second,
        revision: third,
        snapshot: b.save.mock.calls[0]?.[0],
      })
    );
    expect(b.status).toHaveBeenLastCalledWith(
      expect.objectContaining({ syncStatus: 'synced' })
    );
  });
  it('renames the board and autosaves an existing local edit against the returned revision', async () => {
    const b = await openReceiver();
    b.local();
    await act(async () => {
      await b.editor.current!.rename('Planning');
    });
    expect(b.transport.sendCommit).toHaveBeenCalledWith({
      kind: 'metadata',
      baseRevision: first,
      revision: second,
    });
    await b.advance();
    expect(b.save).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ revision: second })
    );
    expect(b.status).toHaveBeenLastCalledWith(
      expect.objectContaining({ syncStatus: 'synced' })
    );
  });
  it('retains the losing local scene when a competing commit arrives while dirty', async () => {
    const b = await openReceiver(async () => ({
      revision: second,
      snapshot: { elements: [makeElement('peer')] },
    }));
    b.local();
    b.peerSave();
    act(() =>
      b.handlers.onCommit?.({
        kind: 'scene',
        baseRevision: first,
        revision: second,
        snapshot: { elements: [] },
      })
    );
    await b.advance();
    expect(b.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        elements: [expect.objectContaining({ id: 'fromB' })],
      }),
      expect.objectContaining({ revision: first })
    );
    expect(b.status).toHaveBeenLastCalledWith(
      expect.objectContaining({ syncStatus: 'conflict' })
    );
  });
  it('parks a missing precondition with a reload-required status', async () => {
    const b = await openReceiver();
    b.save.mockRejectedValueOnce(
      Object.assign(new Error('Reload'), { status: 428 })
    );
    b.local();
    await b.advance();
    expect(b.status).toHaveBeenLastCalledWith(
      expect.objectContaining({
        syncStatus: 'reload-required',
        isConnected: false,
      })
    );
    await act(async () => {
      await b.editor.current?.save();
    });
    expect(b.save).toHaveBeenCalledTimes(1);
  });
});

it('aborts a pending save and never announces its late response after unmount', async () => {
  const b = await openReceiver();
  let resolve!: (value: { revision: string }) => void;
  b.save.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  b.local();
  await b.advance();
  const signal = b.save.mock.calls[0]?.[1]?.signal;
  expect(signal?.aborted).toBe(false);
  b.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    resolve({ revision: second });
  });
  expect(b.transport.sendCommit).not.toHaveBeenCalled();
  vi.useRealTimers();
});
it('recovers once from an external rename only if the stored scene still equals the observed base', async () => {
  const load = vi.fn(async () => ({ revision: second, snapshot: null }));
  const b = await openReceiver(load);
  try {
    b.peerSave();
    b.local();
    await b.advance();
    expect(load).toHaveBeenCalledOnce();
    expect(b.save.mock.calls.map(([, options]) => options?.revision)).toEqual([
      first,
      second,
    ]);
    expect(b.status).toHaveBeenLastCalledWith(
      expect.objectContaining({ syncStatus: 'synced' })
    );
  } finally {
    vi.useRealTimers();
  }
});
it('keeps a conflicting scene when the authoritative read fails', async () => {
  const b = await openReceiver(async () => {
    throw new Error('Read unavailable');
  });
  try {
    b.peerSave();
    b.local();
    await b.advance();
    expect(b.save).toHaveBeenCalledTimes(1);
    expect(b.status).toHaveBeenLastCalledWith(
      expect.objectContaining({ syncStatus: 'conflict' })
    );
  } finally {
    vi.useRealTimers();
  }
});
