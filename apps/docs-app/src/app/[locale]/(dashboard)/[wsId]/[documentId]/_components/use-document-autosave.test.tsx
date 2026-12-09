// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import {
  createWorkspaceDocumentWriter,
  InternalApiError,
  updateWorkspaceDocumentInTab,
  type WorkspaceDocumentWriter,
} from '@tuturuuu/internal-api';
import type { WorkspaceDocument } from '@tuturuuu/types';
import { NextIntlClientProvider } from 'next-intl';
import { type ReactNode, useCallback, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import appEn from '../../../../../../../messages/en.json';
import common1 from '../../../../../../i18n/shell-messages/en.common-1.json';
import common2 from '../../../../../../i18n/shell-messages/en.common-2.json';
import common3 from '../../../../../../i18n/shell-messages/en.common-3.json';
import { useDocumentActions } from './use-document-actions';
import { useDocumentAutosave } from './use-document-autosave';

vi.mock('@/i18n/routing', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const DOC = '00000000-0000-4000-8000-0000000000d2';
const V1 = '2026-12-08T05:00:00.000001+00:00';
const V2 = '2026-12-08T05:00:01.000002+00:00';
const BODY = { type: 'doc', content: [{ type: 'paragraph' }] };
// The bundle the app serves: its own messages plus the shell's `common`.
const en = { ...appEn, common: { ...common1, ...common2, ...common3 } };

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

/** The editor's save wiring: actions own the status, autosave the body. */
function useEditorSaving(writer: WorkspaceDocumentWriter) {
  const [document, setDocument] = useState<Partial<WorkspaceDocument>>({
    id: DOC,
    updated_at: V1,
  });
  const [conflict, setConflict] = useState(false);
  const onConflict = useCallback(() => setConflict(true), []);
  const actions = useDocumentActions({
    wsId: 'ws',
    document,
    setDocument,
    writer,
    onConflict,
  });
  const autosave = useDocumentAutosave(
    'ws',
    DOC,
    document,
    { current: () => BODY },
    actions.updateSyncStatus,
    writer,
    actions.reportConflict
  );
  return { actions, autosave, conflict };
}

function renderEditor(
  update: NonNullable<
    Parameters<typeof createWorkspaceDocumentWriter>[0]['update']
  >
) {
  const writer = createWorkspaceDocumentWriter({
    workspaceId: 'ws',
    documentId: DOC,
    baseUpdatedAt: V1,
    update,
  });
  return renderHook(() => useEditorSaving(writer), { wrapper });
}

describe('Docs autosave after a same-tab sidebar move', () => {
  it('raises the conflict notice and an unsaved status when the move meets a newer version', async () => {
    const update = vi
      .fn()
      .mockRejectedValueOnce(
        new InternalApiError('stale', 409, 'DOCUMENT_VERSION_CONFLICT')
      );
    const { result, unmount } = renderEditor(update);

    await act(async () => {
      await expect(
        updateWorkspaceDocumentInTab('ws', DOC, { position: 1 })
      ).rejects.toThrow();
    });
    expect(result.current.conflict).toBe(true);
    await vi.waitFor(() =>
      expect(result.current.actions.syncStatus).toMatchObject({
        type: 'error',
        message: 'Not saved: changed elsewhere',
        retryable: false,
      })
    );

    // Typing, autosave and retry afterwards send nothing and stay unsaved.
    await act(async () => {
      result.current.actions.markSaving();
      result.current.autosave.handleContentChange(BODY);
      result.current.autosave.handleRetrySave();
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(result.current.actions.syncStatus.type).toBe('error');
    unmount();
  });

  it('keeps saving after its own move, carrying the version the move returned', async () => {
    const update = vi.fn().mockResolvedValue({ message: 'ok', updated_at: V2 });
    const { result, unmount } = renderEditor(update);

    await act(async () => {
      await updateWorkspaceDocumentInTab('ws', DOC, { position: 1 });
      result.current.autosave.handleContentChange(BODY);
    });
    await vi.waitFor(() =>
      expect(result.current.actions.syncStatus.type).toBe('saved')
    );
    expect(result.current.conflict).toBe(false);
    expect(update.mock.calls.map(([, , payload]) => payload)).toEqual([
      { position: 1, base_updated_at: V1 },
      { content: JSON.stringify(BODY), base_updated_at: V2 },
    ]);
    unmount();
  });
});
