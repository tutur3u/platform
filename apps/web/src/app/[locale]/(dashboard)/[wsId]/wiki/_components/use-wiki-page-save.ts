'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WikiPutResult } from '@tuturuuu/internal-api/wiki';
import { useState } from 'react';
import { wikiClient, wikiKeys } from './wiki-queries';

export type WikiSaveState =
  | { kind: 'idle' }
  | {
      kind: 'conflict';
      latest: { body: string; revision: number; updatedBy: string | null };
    }
  | { kind: 'parent_missing' };

export interface WikiSaveInput {
  path: string;
  title: string;
  body: string;
  message?: string;
  baseRevision?: number;
  createParents?: boolean;
}

/**
 * Idempotent put-by-path. A 409 loads the newer revision so the editor can
 * offer compare / keep mine / discard; success hands back the result.
 */
export function useWikiPageSave({
  wsId,
  spaceSlug,
  onSaved,
}: {
  wsId: string;
  spaceSlug: string;
  onSaved: (result: WikiPutResult) => void;
}) {
  const queryClient = useQueryClient();
  const client = wikiClient(wsId);
  const [state, setState] = useState<WikiSaveState>({ kind: 'idle' });

  const save = useMutation({
    mutationFn: async (input: WikiSaveInput) => {
      const result = await client.putPage(spaceSlug, {
        path: input.path,
        title: input.title,
        body: input.body,
        ...(input.message?.trim() && { message: input.message.trim() }),
        ...(input.baseRevision !== undefined && {
          base_revision: input.baseRevision,
        }),
        create_parents: input.createParents ?? false,
      });
      if (result.status !== 'conflict') return { result, latest: null };
      const latest = await client.getPage(spaceSlug, input.path);
      return { result, latest };
    },
    onSuccess: ({ result, latest }) => {
      if (result.status === 'conflict' && latest) {
        setState({
          kind: 'conflict',
          latest: {
            body: latest.body,
            revision: latest.revision,
            updatedBy: latest.updated_by?.name ?? null,
          },
        });
        return;
      }
      if (result.status === 'parent_missing') {
        setState({ kind: 'parent_missing' });
        return;
      }
      setState({ kind: 'idle' });
      void queryClient.invalidateQueries({ queryKey: wikiKeys.all(wsId) });
      onSaved(result);
    },
  });

  return { state, save, reset: () => setState({ kind: 'idle' }) };
}
