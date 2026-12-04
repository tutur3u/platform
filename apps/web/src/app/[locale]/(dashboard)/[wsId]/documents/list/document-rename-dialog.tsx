'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateWorkspaceDocument } from '@tuturuuu/internal-api/documents';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { documentHierarchyQueryKey } from '@/lib/documents/hierarchy';
import { isDocsRoomActive } from './error-reason';
import { docsKeys } from './queries';

type RenameProps = {
  wsId: string;
  documentId: string;
  /** The doc's editor, offered when a live session blocks the rename. */
  href: string;
  name: string;
  onDone: () => void;
};

/** Mounted with the dialog, so every opening starts from the stored name. */
function RenameForm({ wsId, documentId, href, name, onDone }: RenameProps) {
  const t = useTranslations('docs-list');
  const router = useRouter();
  const queryClient = useQueryClient();
  const fieldId = useId();
  const [value, setValue] = useState(name);
  const rename = useMutation({
    mutationFn: (next: string) =>
      updateWorkspaceDocument(wsId, documentId, { name: next }),
    onSuccess: () => {
      toast.success(t('renamed'));
      onDone();
      void queryClient.invalidateQueries({ queryKey: docsKeys.all(wsId) });
      void queryClient.invalidateQueries({
        queryKey: documentHierarchyQueryKey(wsId),
      });
    },
    onError: (error) => {
      if (!isDocsRoomActive(error)) {
        toast.error(t('rename_failed'));
        return;
      }
      toast.error(t('rename_room_active'), {
        action: { label: t('open_doc'), onClick: () => router.push(href) },
      });
    },
  });
  const trimmed = value.trim();
  const canSave = trimmed !== '' && trimmed !== name && !rename.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) rename.mutate(trimmed);
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t('rename_title')}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={fieldId}>{t('rename_label')}</Label>
        <Input
          id={fieldId}
          value={value}
          placeholder={t('rename_placeholder')}
          autoComplete="off"
          disabled={rename.isPending}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={rename.isPending}
          onClick={onDone}
        >
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={!canSave}>
          {rename.isPending ? t('renaming') : t('rename_save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Renames a doc in place; the list and the hierarchy refetch afterwards. */
export function DocumentRenameDialog({
  open,
  onOpenChange,
  ...props
}: Omit<RenameProps, 'onDone'> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <RenameForm {...props} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
