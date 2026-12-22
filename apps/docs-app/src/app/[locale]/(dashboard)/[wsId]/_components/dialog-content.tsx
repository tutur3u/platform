'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createWorkspaceDocument } from '@tuturuuu/internal-api';
import { documentHierarchyQueryKey } from '@tuturuuu/docs-core/hierarchy';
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
import { useRouter } from '@/i18n/routing';
import { docsKeys } from '../_lib/queries';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import * as z from 'zod';

interface MyDialogContentProps {
  wsId: string;
}

const FormSchema = z.object({
  name: z.string().min(1),
});

export default function MyDialogContent({ wsId }: MyDialogContentProps) {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [loading, setLoading] = useState(false);

  const form = useForm({
    resolver: zodResolver(FormSchema),
    values: {
      name: '',
    },
  });

  const onSubmit = async (data: z.infer<typeof FormSchema>) => {
    setLoading(true);
    try {
      await createDocumentAction(wsId, data.name, router, () => {
        form.reset();
        void queryClient.invalidateQueries({ queryKey: docsKeys.all(wsId) });
        void queryClient.invalidateQueries({
          queryKey: documentHierarchyQueryKey(wsId),
        });
      });
    } catch (error) {
      setLoading(false);
      console.error('Failed to create document:', error);
      toast.error(t('documents.create-document-error'));
    }
  };

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t('ws-documents.create')}</DialogTitle>
      </DialogHeader>
      <DialogDescription>
        {t('ws-documents.create_description')}
      </DialogDescription>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-3">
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
                    disabled={loading}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t('common.processing') : t('ws-documents.create')}
          </Button>
        </form>
      </Form>
    </DialogContent>
  );
}

async function createDocumentAction(
  wsId: string,
  documentName: string,
  router: ReturnType<typeof useRouter>,
  callback: () => void
) {
  const { id } = await createWorkspaceDocument(wsId, { name: documentName });
  callback();
  router.push(`/${wsId}/${id}`);
}
