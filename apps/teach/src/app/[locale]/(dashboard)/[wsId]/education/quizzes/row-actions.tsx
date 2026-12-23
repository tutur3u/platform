'use client';

import { useMutation } from '@tanstack/react-query';
import { Ellipsis } from '@tuturuuu/icons';
import { deleteWorkspaceQuiz } from '@tuturuuu/internal-api';
import type { WorkspaceQuiz } from '@tuturuuu/types';
import { Button } from '@tuturuuu/ui/button';
import ModifiableDialogTrigger from '@tuturuuu/ui/custom/modifiable-dialog-trigger';
import type { Row } from '@tuturuuu/ui/custom/tables/data-table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/hooks/use-toast';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useClassRefusal } from '@/lib/use-class-refusal';
import WorkspaceQuizForm from './form';

interface WorkspaceQuizRowActionsProps {
  row: Row<WorkspaceQuiz>;
}

export function WorkspaceQuizRowActions({ row }: WorkspaceQuizRowActionsProps) {
  const router = useRouter();
  const t = useTranslations();
  const explainRefusal = useClassRefusal();

  const data = row.original;

  const deleteMutation = useMutation({
    mutationFn: async () => deleteWorkspaceQuiz(data.ws_id, data.id),
    onSuccess: () => {
      router.refresh();
    },
    onError: (error) => {
      toast({
        title: 'Failed to delete workspace quiz',
        description:
          explainRefusal(error) ??
          (error instanceof Error ? error.message : String(error)),
      });
    },
  });

  const [showEditDialog, setShowEditDialog] = useState(false);

  if (!data.id || !data.ws_id) return null;

  return (
    <div className="flex items-center justify-end gap-2">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="flex h-8 w-8 p-0 data-[state=open]:bg-muted"
          >
            <Ellipsis className="h-4 w-4" />
            <span className="sr-only">Open menu</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[160px]">
          <DropdownMenuItem onClick={() => setShowEditDialog(true)}>
            {t('common.edit')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => deleteMutation.mutate()}
            disabled={deleteMutation.isPending}
          >
            {t('common.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ModifiableDialogTrigger
        data={data}
        open={showEditDialog}
        title={t('ws-quizzes.edit')}
        editDescription={t('ws-quizzes.edit_description')}
        setOpen={setShowEditDialog}
        form={<WorkspaceQuizForm wsId={data.ws_id} data={data} />}
      />
    </div>
  );
}
