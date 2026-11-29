'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createWorkspaceDocument } from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from '@/i18n/routing';
import { docsKeys } from '../_lib/queries';
import { useTranslations } from 'next-intl';
import { documentHierarchyQueryKey } from '@tuturuuu/docs-core/hierarchy';
import { importedDocumentName } from '@tuturuuu/docs-core/markdown';
import { importErrorKey, readMarkdownFile } from './read-markdown-file';

/** Creates a new doc from a Markdown file and opens it. */
export function useImportMarkdownDocument(wsId: string) {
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
      router.push(`/${wsId}/${id}`);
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
