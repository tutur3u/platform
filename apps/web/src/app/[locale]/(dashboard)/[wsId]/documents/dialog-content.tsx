'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createWorkspaceDocument } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@tuturuuu/ui/form';
import { useForm } from '@tuturuuu/ui/hooks/use-form';
import { Input } from '@tuturuuu/ui/input';
import { zodResolver } from '@tuturuuu/ui/resolvers';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as z from 'zod';
import { documentHierarchyQueryKey } from '@/lib/documents/hierarchy';
import { docsKeys } from './list/queries';

interface MyDialogContentProps {
  wsId: string;
  /** The workspace segment the new doc opens under, such as `personal`. */
  routeWsId?: string;
}

const FormSchema = z.object({
  name: z.string().trim().min(1),
});

/** Names a new doc, creates it and opens it in the editor. */
export default function MyDialogContent({
  wsId,
  routeWsId = wsId,
}: MyDialogContentProps) {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();

  const form = useForm({
    resolver: zodResolver(FormSchema),
    values: {
      name: '',
    },
  });

  const create = useMutation({
    mutationFn: (name: string) => createWorkspaceDocument(wsId, { name }),
    onSuccess: ({ id }) => {
      form.reset();
      void queryClient.invalidateQueries({ queryKey: docsKeys.all(wsId) });
      void queryClient.invalidateQueries({
        queryKey: documentHierarchyQueryKey(wsId),
      });
      router.push(`/${routeWsId}/documents/${id}`);
    },
    onError: () => toast.error(t('docs-list.create_failed')),
  });

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t('ws-documents.create')}</DialogTitle>
        <DialogDescription>
          {t('ws-documents.create_description')}
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((data) => create.mutate(data.name))}
          className="grid gap-4"
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('documents.document-name')}</FormLabel>
                <FormControl>
                  <Input
                    placeholder={t('documents.document-name-placeholder')}
                    autoComplete="off"
                    required
                    {...field}
                    disabled={create.isPending || create.isSuccess}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <Button
            type="submit"
            className="w-full"
            disabled={create.isPending || create.isSuccess}
          >
            {create.isPending || create.isSuccess
              ? t('common.processing')
              : t('ws-documents.create')}
          </Button>
        </form>
      </Form>
    </DialogContent>
  );
}
