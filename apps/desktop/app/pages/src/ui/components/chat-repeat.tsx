import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Repeat, X } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { useMemo } from 'react';
import type { Keep } from '../../chat-changes/added-since';
import { repeatsIn, saysWhat, taskTitle } from '../../domain/repeat-words';
import { api } from '../api';
import { useI18n } from '../i18n';
import { useCreateRecords, useUndoNew } from '../queries';
import { localDay } from '../routes/tasks/model';
import { Small } from './record-guidance-row';
import { sayKept } from './undo-kept';
import { RepeatAnswers, RepeatNote, RepeatTask, useRepeats } from './repeat';

const answersQuery = { queryKey: ['repeats', 'answers'], queryFn: () => api<{ keys: string[] }>('/api/repeats/answers') };

/** Offers a repeating task for how often something happens in the person's own message. The message itself stays as it is. */
export function ChatRepeat({ threadId, text }: { threadId: string; text: string }) {
  const found = useMemo(() => repeatsIn(text, localDay(new Date()), 1)[0], [text]);
  return found && (found.ask === 'lunar' || saysWhat(found)) ? <Offer id={`${threadId}:${found.phrase.toLocaleLowerCase()}`} found={found} /> : null;
}

function Offer({ id, found }: { id: string; found: ReturnType<typeof repeatsIn>[number] }) {
  const { t, errorMessage } = useI18n();
  const repeats = useRepeats();
  const client = useQueryClient();
  const create = useCreateRecords('default-tasks');
  const back = useUndoNew();
  const answers = useQuery(answersQuery);
  const failed = (error: unknown) => { toast.error(errorMessage(error)); };
  const answer = useMutation({
    mutationFn: (restore: boolean) => api('/api/repeats/answers', { method: 'POST', body: { keys: [id], restore } }),
    onError: failed, onSettled: () => client.invalidateQueries({ queryKey: answersQuery.queryKey }),
  });
  if (!answers.data || answers.data.keys.includes(id)) return null;
  const busy = create.isPending || answer.isPending;
  const title = taskTitle(found);
  const { rule, ask } = found;
  const takeBack = (id: string, keep?: Keep) => back.mutate({ id, keep }, {
    // Offered again, a task that stays would soon be there twice.
    onSuccess: ({ kept }) => { if (kept) toast.success(t('undoKept.partly')); else answer.mutate(true); },
    onError: (error) => { if (!sayKept(error, (keep) => takeBack(id, keep))) failed(error); },
  });
  const add = (name: string, repeat: string) => create.mutate([{ title: name, status: 'todo', repeat }], {
    onError: failed,
    onSuccess: ([task]) => {
      answer.mutate(false);
      toast.success(t('guidance.taskAdded'), { action: { label: t('app.undo'), onClick: () => takeBack(task!.id) } });
    },
  });
  return (
    <section aria-label={t('field.repeat')} data-chat-repeat="" className="mt-1.5 flex max-w-full flex-wrap items-center justify-end gap-x-2 gap-y-1 text-sm">
      <p className="flex min-w-0 items-start gap-1.5 text-left [overflow-wrap:anywhere]"><Repeat aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span>{rule && !ask ? t('repeat.offer', { what: repeats.what(rule) }) : t('repeat.offerOpen')}
          <span className="block text-muted-foreground text-xs">{ask ? <>{t('repeat.from', { phrase: found.phrase })}. <RepeatNote {...found} /></> : t('repeat.asTask', { title })}</span></span></p>
      <span className="flex flex-wrap items-center gap-1">
        <RepeatAnswers found={found} busy={busy} use={(value) => add(title, value)}>
          <RepeatTask title={title} value={ask === 'meaning' ? found.phrase : rule ?? found.phrase} disabled={busy} onSave={add} />
        </RepeatAnswers>
        <Small label={`${t('mind.later')}: ${found.phrase}`} hint={t('mind.later')} disabled={busy}
          onClick={() => answer.mutate(false, { onSuccess: () => toast(t('guidance.dismissed'), { action: { label: t('app.undo'), onClick: () => answer.mutate(true) } }) })}><X aria-hidden="true" /></Small>
      </span>
    </section>
  );
}
