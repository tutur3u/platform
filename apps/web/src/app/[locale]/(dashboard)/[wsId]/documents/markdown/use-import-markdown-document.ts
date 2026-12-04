'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createWorkspaceDocument } from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { documentHierarchyQueryKey } from '@/lib/documents/hierarchy';
import { importedDocumentName } from '@/lib/documents/markdown';
import { docsKeys } from '../list/queries';
import { importErrorKey, readMarkdownFile } from './read-markdown-file';

/**
 * Creates a new doc from a Markdown file and opens it. `routeWsId` is the
 * workspace segment the doc opens under, such as `personal`.
 */
export function useImportMarkdownDocument(wsId: string, routeWsId = wsId) {
  const t = useTranslations('docs-markdown');
  const router = useRouter();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (file: File) => {
      const result = await readMarkdownFile(file);
      if (!result.ok) throw new Error(importErrorKey(result.reason));
      const created = await createWorkspaceDocument(wsId, {
        name: importedDocumentName(
          result.fileName,
          result.title,
          t('untitled')
        ),
        content: JSON.stringify(result.doc),
      });
      return { id: created.id, fileName: result.fileName };
    },
    onSuccess: ({ id, fileName }) => {
      toast.success(t('imported', { file: fileName }));
      void queryClient.invalidateQueries({ queryKey: docsKeys.all(wsId) });
      void queryClient.invalidateQueries({
        queryKey: documentHierarchyQueryKey(wsId),
      });
      router.push(`/${routeWsId}/documents/${id}`);
    },
    onError: (error) => {
      const key =
        error.message === 'import_invalid_type' ||
        error.message === 'import_too_large'
          ? error.message
          : 'import_failed';
      toast.error(t(key));
    },
  });
}
