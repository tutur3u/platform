import { Loading } from '../loading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Brain, Puzzle, SlidersHorizontal } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@tuturuuu/ui/dialog';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import type { ChatDetail } from '../../../chat/types';
import { type ChatChoices, type Choice, STUDIO_LIMITS } from '../../../studio/types';
import { api } from '../../api';
import { chatQuery, needsStudioReview } from '../../chat-api';
import { useI18n } from '../../i18n';
import { Markdown } from '../markdown';
import { BUILTIN_ICONS } from './builtin-icons';

export function StudioPicker({ threadId, disabled, reviewed, onReview }: {
  threadId: string;
  disabled: boolean;
  reviewed: ChatDetail['studio'];
  onReview: (studio: ChatDetail['studio']) => void;
}) {
  const { t, language, errorMessage } = useI18n();
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const path = '/api/studio/chat/' + encodeURIComponent(threadId);
  // The closed picker and send action must show and submit the same selected versions.
  const detail = useQuery({ ...chatQuery(threadId), enabled: false });
  const key = ['studio', 'chat', threadId, detail.data?.thread.scope];
  const choices = useQuery({
    queryKey: key, queryFn: ({ signal }) => api<ChatChoices>(path, { signal }),
    enabled: open, staleTime: 0, gcTime: 0, refetchOnWindowFocus: true,
  });
  const selected = choices.data?.entries.filter((entry) => entry.selected);
  const pendingReview = needsStudioReview(reviewed, detail.data?.studio ?? []);
  const changed = pendingReview || (selected && needsStudioReview(reviewed, selected));
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (body: { revision: string; chatRevision: string; ids: string[]; locale: typeof language }) => {
      const data = await api<ChatChoices>(path, { method: 'PUT', body });
      const query = new URLSearchParams({ revision: data.chatRevision });
      const studio = await api<ChatDetail['studio']>(`/api/chat/${threadId}/selection?${query}`);
      return { data, studio };
    },
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: async ({ data, studio }) => {
      const { queryKey } = chatQuery(threadId);
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, (current) => current && { ...current, studio });
      client.setQueryData(key, data);
      onReview(studio);
    },
    onError: () => { void client.invalidateQueries({ queryKey: key }); },
  });
  const count = open && choices.data ? choices.data.entries.filter((entry) => entry.selected).length : detail.data?.studio.length;
  const label = detail.isError ? t('studio.unavailable') : count ? t('studio.active', { n: count }) : t('studio.picker');
  const toggle = (entry?: Choice, confirm = false) => {
    const current = choices.data;
    if (!current || save.isPending || disabled || choices.isFetching || (entry && changed)) return;
    // Confirmation writes back only the versions shown, guarded by both revisions.
    const ids = confirm ? current.entries.filter((item) => item.selected).map((item) => item.id)
      : entry ? current.entries.filter((item) => {
      if (entry.id === item.id) return !item.selected;
      return item.selected && !(entry.kind === 'skill' && item.kind === 'skill');
    }).map((item) => item.id) : [];
    save.mutate({ revision: current.revision, chatRevision: current.chatRevision, ids, locale: language });
  };
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (save.isPending) return;
      setOpen(next);
      if (!next) {
        save.reset();
        client.removeQueries({ queryKey: key, exact: true });
      }
    }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant={count ? 'secondary' : 'ghost'} disabled={disabled}
          title={label} aria-label={changed ? t('studio.reviewPicker') : label} className="gap-1 px-2">
          <SlidersHorizontal aria-hidden="true" />{detail.isError || changed ? '!' : count || null}
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('studio.picker')}</DialogTitle>
          <DialogDescription>{t('studio.pickerHint', { n: STUDIO_LIMITS.recall })}</DialogDescription>
        </DialogHeader>
        {choices.isError ? <div role="alert" className="space-y-2 text-sm">
          <p>{errorMessage(choices.error)}</p>
          <Button type="button" variant="outline" onClick={() => void choices.refetch()}>{t('app.retry')}</Button>
        </div> : choices.isPending ? <Loading /> :
          <ChoiceList entries={choices.data.entries} disabled={changed || disabled || save.isPending || choices.isFetching} toggle={toggle} />}
        {changed && choices.data && <p role="status" className="text-muted-foreground text-sm">{t('studio.checkSelection')}</p>}
        {save.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(save.error)}</p>}
        <DialogFooter>
          {choices.data?.entries.some((item) => item.selected) && (
            <Button type="button" variant="outline" onClick={() => toggle()} disabled={disabled || save.isPending || choices.isFetching}>
              {t('studio.clear')}
            </Button>
          )}
          {changed && choices.data && !choices.isError && (
            <Button type="button" onClick={() => toggle(undefined, true)} disabled={disabled || save.isPending || choices.isFetching}>
              {t('studio.review')}
            </Button>
          )}
          <DialogClose asChild>
            <Button type="button" disabled={save.isPending}>{t('app.close')}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChoiceList({ entries, disabled, toggle }: { entries: Choice[]; disabled: boolean; toggle: (entry: Choice) => void }) {
  const { t } = useI18n();
  const id = useId();
  const full = entries.filter((item) => item.selected && item.kind === 'memory').length >= STUDIO_LIMITS.recall;
  if (!entries.length) return <p className="text-muted-foreground text-sm">{t('studio.pickerEmpty')}</p>;
  return (
    <div className="max-h-[50dvh] space-y-4 overflow-y-auto px-1">
      {(['skill', 'builtin', 'memory'] as const).map((group) => {
        if (group === 'builtin') return <BuiltinChoices key={group} entries={entries} disabled={disabled} toggle={toggle} />;
        const kind = group;
        const Icon = kind === 'skill' ? BookOpen : Brain;
        const own = entries.filter((item) => item.kind === kind && !item.builtin);
        if (!own.length) return null;
        return (
          <section key={kind} className="space-y-1">
            <h3 className="flex items-center gap-2 font-semibold text-sm"><Icon className="size-4" aria-hidden="true" />{t(kind === 'skill' ? 'skill.yours' : 'studio.memory')}</h3>
            {own.map((item) => (
              <div key={item.id} className="flex items-start gap-3 border-t py-3 text-sm">
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <label htmlFor={id + item.id} className="cursor-pointer font-medium">{item.title}</label>
                  <div id={id + item.id + '-preview'} className="text-muted-foreground"><Markdown text={item.preview} /></div>
                </div>
                <Switch id={id + item.id} aria-describedby={id + item.id + '-preview'} disabled={disabled || (kind === 'memory' && !item.selected && full)}
                  checked={item.selected} onCheckedChange={() => toggle(item)} />
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** Skills that come with the app take one short row each. Their full words are in Settings. */
function BuiltinChoices({ entries, disabled, toggle }: { entries: Choice[]; disabled: boolean; toggle: (entry: Choice) => void }) {
  const { t } = useI18n();
  const id = useId();
  const items = entries.filter((item) => item.builtin);
  if (!items.length) return null;
  return (
    <section className="space-y-1">
      <h3 className="flex items-center gap-2 font-semibold text-sm"><Puzzle className="size-4" aria-hidden="true" />{t('skill.builtin')}</h3>
      {items.map((item) => {
        const Icon = BUILTIN_ICONS[item.builtin!];
        return (
          <div key={item.id} className="flex items-center gap-3 border-t py-2 text-sm">
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1 wrap-anywhere">
              <label htmlFor={id + item.id} className="cursor-pointer font-medium">{t(`skill.${item.builtin!}.name`)}</label>
              <p id={id + item.id + '-line'} className="text-muted-foreground text-xs">{t(`skill.${item.builtin!}.line`)}</p>
            </div>
            <Switch id={id + item.id} aria-describedby={id + item.id + '-line'} disabled={disabled} checked={item.selected} onCheckedChange={() => toggle(item)} />
          </div>
        );
      })}
    </section>
  );
}
