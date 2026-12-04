'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import type { ArenaQuestionInput } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { sendQuizArenaAction } from '../../lib/quiz-arena-client';
import {
  BankField,
  metadataDraft,
  MetadataFields,
  metadataInput,
} from './fields';
import { bankActionSchema, type BankListRow } from './schema';

export function BankEditor({
  meetingId,
  accountId,
  row,
  onClose,
  onSaved,
  restoreFocus,
}: {
  meetingId: string;
  accountId: string;
  row: BankListRow;
  onClose: () => void;
  onSaved: () => void;
  restoreFocus: () => void;
}) {
  const t = useTranslations('meet.call.questionBank');
  const query = useQuery({
    queryKey: [
      'meet-question-bank-editor',
      meetingId,
      accountId,
      row.id,
      row.revision,
    ],
    queryFn: async ({ signal }) => {
      const { bankQuestion } = await sendQuizArenaAction(
        meetingId,
        { action: 'bank_read', id: row.id },
        signal
      );
      if (!bankQuestion) throw new Error();
      return bankQuestion;
    },
    retry: false,
    gcTime: 0,
    meta: { persist: false },
  });
  const save = useMutation({
    gcTime: 0,
    mutationFn: (action: Parameters<typeof sendQuizArenaAction>[1]) =>
      sendQuizArenaAction(meetingId, action),
    onSuccess: onSaved,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <LocalizedDialogContent
        className="max-h-[85dvh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('edit')}</DialogTitle>
        </DialogHeader>
        {query.isPending ? (
          <Skeleton className="h-32" aria-label={t('loading')} />
        ) : query.isError ? (
          <div role="alert" className="space-y-2">
            <p>{t('error')}</p>
            <Button variant="outline" onClick={() => void query.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <BankEditForm
            question={query.data}
            row={row}
            pending={save.isPending}
            failed={save.isError}
            conflict={
              (save.error as { status?: number } | null)?.status === 409
            }
            onClose={onClose}
            onSave={save.mutate}
          />
        )}
      </LocalizedDialogContent>
    </Dialog>
  );
}

function BankEditForm({
  question,
  row,
  pending,
  failed,
  conflict,
  onClose,
  onSave,
}: {
  question: ArenaQuestionInput;
  row: BankListRow;
  pending: boolean;
  failed: boolean;
  conflict: boolean;
  onClose: () => void;
  onSave: (action: Parameters<typeof sendQuizArenaAction>[1]) => void;
}) {
  const t = useTranslations('meet.call.questionBank');
  const groupId = useId();
  const [draft, setDraft] = useState(question);
  const [metadata, setMetadata] = useState(() => metadataDraft(row));
  const [answers, setAnswers] = useState(
    question.type === 'open_text'
      ? (question.acceptedAnswers?.join('\n') ?? '')
      : ''
  );
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || conflict) return;
        const parsed = bankActionSchema.safeParse({
          action: 'bank_edit',
          id: row.id,
          revision: row.revision,
          ...metadataInput(metadata),
          question:
            draft.type === 'single_choice'
              ? draft
              : {
                  ...draft,
                  acceptedAnswers: answers
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean),
                },
        });
        setInvalid(!parsed.success);
        if (parsed.success) onSave(parsed.data);
      }}
    >
      <BankField
        label={t('prompt')}
        placeholder={t('promptPlaceholder')}
        value={draft.question}
        required
        maxLength={240}
        onChange={(event) =>
          setDraft({ ...draft, question: event.target.value })
        }
      />
      {draft.type === 'single_choice' ? (
        <fieldset className="grid gap-2">
          <legend className="font-medium text-sm">{t('correctOption')}</legend>
          <RadioGroup
            value={String(draft.correctIndex)}
            onValueChange={(value) =>
              setDraft({ ...draft, correctIndex: Number(value) })
            }
          >
            {draft.options.map((option, index) => {
              const id = `${groupId}-${index}`;
              const label = t('option', { number: index + 1 });
              return (
                <div key={id} className="flex items-end gap-2">
                  <div className="flex h-9 items-center">
                    <RadioGroupItem id={id} value={String(index)} />
                    <Label className="sr-only" htmlFor={id}>
                      {label}
                    </Label>
                  </div>
                  <BankField
                    label={label}
                    placeholder={t('optionPlaceholder')}
                    value={option}
                    required
                    maxLength={120}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        options: draft.options.map((entry, i) =>
                          i === index ? event.target.value : entry
                        ),
                      })
                    }
                  />
                </div>
              );
            })}
          </RadioGroup>
        </fieldset>
      ) : (
        <BankField
          multiline
          label={t('answers')}
          placeholder={t('answersPlaceholder')}
          value={answers}
          maxLength={967}
          onChange={(event) => setAnswers(event.target.value)}
        />
      )}
      <BankField
        label={t('explanation')}
        placeholder={t('explanationPlaceholder')}
        value={draft.explanation ?? ''}
        maxLength={500}
        onChange={(event) =>
          setDraft({ ...draft, explanation: event.target.value })
        }
      />
      <MetadataFields draft={metadata} onChange={setMetadata} />
      {(invalid || failed) && (
        <p role="alert" className="text-destructive text-sm">
          {t(invalid ? 'invalid' : conflict ? 'conflict' : 'error')}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onClose}
        >
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={pending || conflict}>
          {t('save')}
        </Button>
      </DialogFooter>
    </form>
  );
}
