'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createWorkspaceCourseIndicator,
  type TeachIndicator,
  updateWorkspaceCourseIndicator,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { gradebookKey } from './use-marking-data';

/** Adds a gradebook column, or edits the given one. */
export function ColumnDialog({
  courseId,
  indicator,
  onClose,
  wsId,
}: {
  courseId: string;
  indicator?: TeachIndicator;
  onClose: () => void;
  wsId: string;
}) {
  const t = useTranslations('teachMarking');
  const common = useTranslations('common');
  const queryClient = useQueryClient();
  const [name, setName] = useState(indicator?.name ?? '');
  const [unit, setUnit] = useState(indicator?.unit ?? t('default_unit'));
  const save = useMutation({
    mutationFn: async () => {
      const payload = { name: name.trim(), unit: unit.trim() };
      if (indicator) {
        await updateWorkspaceCourseIndicator(
          wsId,
          courseId,
          indicator.id,
          payload
        );
      } else {
        await createWorkspaceCourseIndicator(wsId, courseId, payload);
      }
    },
    onError: () => toast.error(common('error_saving_content')),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: gradebookKey(wsId, courseId),
      });
      onClose();
    },
  });

  return (
    <Dialog onOpenChange={(open) => !open && !save.isPending && onClose()} open>
      <LocalizedDialogContent aria-describedby={undefined}>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && !save.isPending) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {indicator ? t('edit_column') : t('add_column')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="column-name">{t('name')}</Label>
            <Input
              id="column-name"
              maxLength={128}
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="column-unit">{t('unit')}</Label>
            <Input
              id="column-unit"
              maxLength={64}
              onChange={(event) => setUnit(event.target.value)}
              value={unit}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={save.isPending}
              onClick={onClose}
              type="button"
              variant="outline"
            >
              {common('cancel')}
            </Button>
            <Button disabled={!name.trim() || save.isPending} type="submit">
              {common('save')}
            </Button>
          </DialogFooter>
        </form>
      </LocalizedDialogContent>
    </Dialog>
  );
}
