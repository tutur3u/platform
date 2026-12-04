'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ArenaQuestionInput } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { sendQuizArenaAction } from '../../lib/quiz-arena-client';
import { metadataDraft, MetadataFields, metadataInput } from './fields';
import { bankActionSchema } from './schema';

export const bankListKey = (meetingId: string) =>
  ['meet-question-bank', meetingId] as const;

export function SaveQuestionsButton({
  meetingId,
  questions,
  disabled,
}: {
  meetingId: string;
  questions: ArenaQuestionInput[];
  disabled?: boolean;
}) {
  const t = useTranslations('meet.call.questionBank');
  const client = useQueryClient();
  const [entries, setEntries] = useState<
    Array<{ id: string; question: ArenaQuestionInput }>
  >([]);
  const [draft, setDraft] = useState(metadataDraft);
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    gcTime: 0,
    mutationFn: (action: Parameters<typeof sendQuizArenaAction>[1]) =>
      sendQuizArenaAction(meetingId, action),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: bankListKey(meetingId) });
      toast.success(t('saved'));
      setEntries([]);
    },
  });

  if (!questions.length) return null;
  return (
    <Dialog
      open={entries.length > 0}
      onOpenChange={(open) => {
        if (save.isPending) return;
        save.reset();
        setInvalid(false);
        setDraft(metadataDraft());
        setEntries(
          open
            ? questions.map((question) => ({
                id: crypto.randomUUID(),
                question,
              }))
            : []
        );
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={disabled}>
          {t('saveToBank')}
        </Button>
      </DialogTrigger>
      <LocalizedDialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('saveQuestions', { count: entries.length })}
          </DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (save.isPending) return;
            const metadata = metadataInput(draft);
            const parsed = bankActionSchema.safeParse({
              action: 'bank_save',
              entries: entries.map((entry) => ({ ...entry, ...metadata })),
            });
            setInvalid(!parsed.success);
            if (parsed.success) save.mutate(parsed.data);
          }}
        >
          <MetadataFields draft={draft} onChange={setDraft} />
          {(invalid || save.isError) && (
            <p role="alert" className="text-destructive text-sm">
              {t(
                invalid
                  ? 'invalid'
                  : (save.error as { status?: number } | null)?.status === 403
                    ? 'forbidden'
                    : 'error'
              )}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={() => setEntries([])}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </LocalizedDialogContent>
    </Dialog>
  );
}
