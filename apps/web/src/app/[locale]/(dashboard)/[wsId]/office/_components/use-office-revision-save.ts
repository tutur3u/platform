'use client';

import {
  type OfficeContent,
  workspaceOffice,
} from '@tuturuuu/internal-api/office';
import { useMemo, useState } from 'react';
import { createOfficeRevisionSaver } from '@/lib/office/revision-save';
import {
  acknowledgedRevision,
  OfficeRevisionConflictError,
} from '../_lib/office-content';

export interface OfficeRevisionSaveOptions {
  readonly wsId: string;
  readonly itemId: string;
  /** Item revision the page was rendered from. */
  readonly revision: number;
  readonly schemaVersion: number;
  /** Server-projected; a read-only editor gets no save function. */
  readonly readOnly: boolean;
}

/**
 * Revision-checked saves for one Office item. A conflict rejects the save so
 * the editor keeps its draft dirty, and stays flagged until a save succeeds.
 */
export function useOfficeRevisionSave({
  wsId,
  itemId,
  revision,
  schemaVersion,
  readOnly,
}: OfficeRevisionSaveOptions) {
  const [conflict, setConflict] = useState(false);

  const save = useMemo(() => {
    if (readOnly) return undefined;
    const office = workspaceOffice(wsId);
    const write = createOfficeRevisionSaver<OfficeContent>({
      revision,
      schemaVersion,
      transport: {
        write: async (input) =>
          acknowledgedRevision(await office.saveContent(itemId, input)),
      },
    });
    return async (content: OfficeContent, signal?: AbortSignal) => {
      try {
        await write(content, signal);
        setConflict(false);
      } catch (error) {
        if (error instanceof OfficeRevisionConflictError) setConflict(true);
        throw error;
      }
    };
  }, [wsId, itemId, revision, schemaVersion, readOnly]);

  return { save, conflict };
}
