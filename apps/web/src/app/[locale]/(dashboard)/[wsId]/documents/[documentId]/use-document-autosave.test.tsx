// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import {
  InternalApiError,
  updateWorkspaceDocumentInTab,
} from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../../messages/en.json';
import type { SyncStatus } from './document-sync-indicator';
import { useDocumentAutosave } from './use-document-autosave';

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

// The real writer and tab registry, with only the network call replaced.
vi.mock('@tuturuuu/internal-api', async (load) => {
  const actual = await load<typeof import('@tuturuuu/internal-api')>();
  return {
    ...actual,
    createWorkspaceDocumentWriter: (
      options: Parameters<typeof actual.createWorkspaceDocumentWriter>[0]
    ) =>
      actual.createWorkspaceDocumentWriter({
        ...options,
        update: mocks.update,
      }),
  };
});

const DOC = '00000000-0000-4000-8000-0000000000d1';
const V1 = '2026-12-08T05:00:00.000001+00:00';
const V2 = '2026-12-08T05:00:01.000002+00:00';
const BODY = { type: 'doc', content: [{ type: 'paragraph' }] };

function wrapper({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={enMessages}>
      {children}
    </NextIntlClientProvider>
  );
}

function renderAutosave() {
  const statuses: SyncStatus[] = [];
  const view = renderHook(
    () =>
      useDocumentAutosave(
        'ws',
        DOC,
        { id: DOC, updated_at: V1, content: null },
        { current: () => BODY },
        (status) => statuses.push(status)
      ),
    { wrapper }
  );
  return { ...view, statuses };
}

afterEach(() => {
  mocks.update.mockReset();
});

describe('Web Docs autosave after a same-tab sidebar move', () => {
  it('raises the conflict notice and an unsaved status when the move meets a newer version', async () => {
    mocks.update.mockRejectedValueOnce(
      new InternalApiError('stale', 409, 'DOCUMENT_VERSION_CONFLICT')
    );
    const { result, statuses, unmount } = renderAutosave();

    await act(async () => {
      await expect(
        updateWorkspaceDocumentInTab('ws', DOC, { position: 1 })
      ).rejects.toThrow();
    });
    expect(result.current.conflict).toBe(true);
    expect(statuses.at(-1)).toMatchObject({
      type: 'error',
      message: 'Not saved: changed elsewhere',
      retryable: false,
    });

    // Typing and retrying afterwards send nothing and never claim "Saved".
    await act(async () => {
      result.current.handleContentChange(BODY);
      result.current.handleRetrySave();
    });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(statuses.some((status) => status.type === 'saved')).toBe(false);
    expect(statuses.at(-1)?.type).toBe('error');
    unmount();
  });

  it('keeps saving after its own move, carrying the version the move returned', async () => {
    mocks.update
      .mockResolvedValueOnce({ message: 'ok', updated_at: V2 })
      .mockResolvedValueOnce({ message: 'ok', updated_at: V2 });
    const { result, statuses, unmount } = renderAutosave();

    await act(async () => {
      await updateWorkspaceDocumentInTab('ws', DOC, { position: 1 });
      result.current.handleContentChange(BODY);
    });
    await vi.waitFor(() => expect(statuses.at(-1)?.type).toBe('saved'));
    expect(result.current.conflict).toBe(false);
    expect(mocks.update.mock.calls.map(([, , payload]) => payload)).toEqual([
      { position: 1, base_updated_at: V1 },
      { content: JSON.stringify(BODY), base_updated_at: V2 },
    ]);
    unmount();
  });
});
