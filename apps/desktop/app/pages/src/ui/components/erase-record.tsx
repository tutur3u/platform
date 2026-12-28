import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, Trash2 } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useId, useState } from 'react';
import type { DeletedRecord, ErasePlan, EraseResult } from '../../data/erase-types';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import { forgetErased } from '../lib/forget-erased';
import { useUndoDelete } from '../queries';
import { useDates } from './date-text';
import { Loading } from './loading';
import { SettingsSection } from './settings-section';

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const SHOWN = 3;

/** Says what goes and what stays, and deletes only after a second yes. */
export function EraseRecord({ id, title, onClose, onErased }: { id: string; title: string; onClose: () => void; onErased?: () => void }) {
  const { t, errorMessage } = useI18n();
  const dates = useDates();
  const client = useQueryClient();
  const [chats, setChats] = useState<string[]>([]);
  const [backup, setBackup] = useState(false);
  const [sure, setSure] = useState(false);
  const { data: plan, error, isFetching, refetch } = useQuery({
    queryKey: ['erase', id], queryFn: () => api<ErasePlan>(`/api/records/${id}/erase`), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, retry: false,
  });
  const erase = useMutation({
    mutationFn: ({ token }: ErasePlan) => api<EraseResult>(`/api/records/${id}/erase`, { method: 'POST', body: { token, chats, backup, confirm: true } }),
    onSuccess: async (result) => {
      onErased?.();
      onClose();
      if (result.backup === null) toast.warning(t('erase.noBackup'));
      if (!result.finished) toast.warning(t('erase.later'));
      else if (result.backup !== null) toast.success(t('erase.done'));
      await forgetErased(client, result.erased);
    },
    onError: (failure) => {
      setSure(false);
      if (failure instanceof ApiError && failure.code === 'erase_changed') { setChats([]); void refetch(); }
    },
  });
  const list = (items: string[]) => [...items.slice(0, SHOWN), ...(items.length > SHOWN ? ['…'] : [])].join('; ');
  const when = (value: number) => dates.exact(value, 'minutes');
  const { stays } = plan ?? {};
  const sounds = (plan?.chats ?? []).reduce((sum, chat) => sum + (chats.includes(chat.id) ? 0 : chat.recordings ?? 0), 0);
  return (
    <AlertDialog open onOpenChange={(open) => !open && !erase.isPending && onClose()}>
      <AlertDialogContent className="flex max-h-[85dvh] flex-col gap-0 p-0 sm:max-w-xl">
        <AlertDialogHeader className="border-b p-5 text-left">
          <AlertDialogTitle className="break-words">{t('erase.title', { name: (plan?.title ?? title) || t('records.untitled') })}</AlertDialogTitle>
          <AlertDialogDescription>{t('erase.hint')}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 text-sm" tabIndex={0} role="group" aria-label={t('erase.hint')}>
          {!plan && !error && <Loading />}
          {error && <p role="alert" className="text-destructive">{errorMessage(error)}</p>}
          {plan && stays && <>
            <Part title={t('erase.goes')} items={[
              t('erase.record', { n: plan.versions }),
              ...plan.moved.map((item) => t('erase.moved', { name: item.title || t('records.untitled'), dataset: item.dataset, n: item.versions })),
              plan.links > 0 && t('erase.links', { n: plan.links }),
              ...plan.originals.filter((item) => !item.shared).map((item) => t('erase.original', { name: item.title, size: size(item.bytes) })),
              plan.facts > 0 && t('erase.facts', { n: plan.facts }),
              plan.learned > 0 && t('erase.learned', { n: plan.learned }),
              plan.suggestions > 0 && t('erase.suggestions', { n: plan.suggestions }),
              plan.advice > 0 && t('erase.advice', { n: plan.advice }),
              plan.search && t('erase.search'),
              plan.summary && t('erase.summary'),
              plan.thoughts > 0 && t('erase.thoughts', { n: plan.thoughts }),
              t('erase.drafts'),
              t('erase.window'),
            ]} />
            {plan.chats.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="font-semibold">{t('erase.chats')}</legend>
                <p className="text-muted-foreground">{t('erase.chatsHint')}</p>
                {plan.chats.map((chat) => (
                  <Choice key={chat.id} checked={chats.includes(chat.id)}
                    onChange={(checked) => setChats(checked ? [...chats, chat.id] : chats.filter((item) => item !== chat.id))}>
                    <span className="block break-words">{chat.title || t('erase.untitledChat')}</span>
                    <span className="block text-muted-foreground text-xs">{t('erase.chatMeta', { n: chat.messages, when: when(chat.updatedAt) })}</span>
                    {chat.recordings && <span className="block text-muted-foreground text-xs">{t('erase.chatSounds', { n: chat.recordings })}</span>}
                  </Choice>
                ))}
                <p className="text-muted-foreground text-xs">{t('erase.chatsLimit')}</p>
              </fieldset>
            )}
            <Part title={t('erase.stays')} items={[
              ...stays.moved.map((item) => t('erase.place', { name: item.title || t('records.untitled'), dataset: item.dataset })),
              ...plan.originals.filter((item) => item.shared).map((item) => t('erase.shared', { name: item.title })),
              ...stays.originals.map((item) => t('erase.copy', { name: item.title, dataset: item.dataset })),
              stays.snapshots.length > 0 && t('erase.snapshots', { n: stays.snapshots.length, list: list(stays.snapshots.map((item) => `${item.name} ${when(item.ts)}`)) }),
              stays.backups.length > 0 && t('erase.backups', { n: stays.backups.length, kept: stays.backupsKept, list: list(stays.backups.map((item) => when(item.createdAt))) }),
              ...stays.files.map((item) => t(item.uploaded ? 'erase.zip' : 'erase.file', { path: item.path, source: item.source })),
              stays.mentions > 0 && t('erase.mentions', { n: stays.mentions }),
              sounds > 0 && t('erase.sounds', { n: sounds }),
              t('erase.accepted'),
              t('erase.elsewhere'),
            ]} />
          </>}
        </div>
        <div className="space-y-3 border-t p-5 text-sm">
          {erase.error && <p role="alert" className="text-destructive">{errorMessage(erase.error)}</p>}
          <Choice checked={backup} onChange={setBackup}>{t('erase.backup')}</Choice>
          <Choice checked={sure} disabled={!plan || isFetching} onChange={(checked) => { setSure(checked); if (checked) erase.reset(); }}><span className="font-medium">{t('erase.understand')}</span></Choice>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={erase.isPending}>{t('app.cancel')}</AlertDialogCancel>
            <Button variant="destructive" disabled={!plan || !sure || isFetching || erase.isPending} onClick={() => plan && erase.mutate(plan)}>
              <Trash2 aria-hidden="true" />{t('erase.action').replace('…', '')}
            </Button>
          </AlertDialogFooter>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Part({ title, items }: { title: string; items: (string | false)[] }) {
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">{title}</h3>
      <ul className="list-disc space-y-1 pl-5">{items.map((item, index) => item && <li key={index} className="break-words">{item}</li>)}</ul>
    </section>
  );
}

function Choice({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(value === true)} />
      <label htmlFor={id} className="min-w-0 flex-1">{children}</label>
    </div>
  );
}

const PAGE = 20;

/** Records that were deleted but not for good. */
export function DeletedRecords() {
  const { t, errorMessage } = useI18n();
  const dates = useDates();
  const client = useQueryClient();
  const undo = useUndoDelete();
  const [limit, setLimit] = useState(PAGE);
  const [erasing, setErasing] = useState<DeletedRecord>();
  const { data } = useQuery({
    queryKey: ['deleted-records', limit], staleTime: 0, placeholderData: (previous) => previous,
    queryFn: () => api<{ total: number; records: DeletedRecord[] }>(`/api/deleted-records?limit=${limit}`),
  });
  const restore = async ({ id, version }: DeletedRecord) => {
    if (version === null) return;
    try {
      await undo.mutateAsync([{ id, version }]);
      toast.success(t('records.restored', { n: 1 }));
      await client.invalidateQueries({ queryKey: ['deleted-records'] });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  if (!data) return null;
  return (
    <SettingsSection id="deleted-records" title={t('erase.deleted')} description={t('erase.deletedHint')}>
      {!data.total && <p className="p-4 text-muted-foreground text-sm">{t('erase.none')}</p>}
      {data.records.map((record) => {
        const name = record.title || t('records.untitled');
        return (
          <div key={record.id} className="flex flex-wrap items-center gap-2 p-4">
            <div className="min-w-40 flex-1">
              <p className="truncate text-sm">{name}</p>
              <p className="text-muted-foreground text-xs">{t('erase.deletedMeta', { collection: record.collection, when: dates.full(record.deletedAt) })}</p>
            </div>
            {record.version !== null && <Button size="sm" variant="ghost" aria-label={`${t('erase.restore')}: ${name}`} disabled={undo.isPending} onClick={() => void restore(record)}>
              <ArchiveRestore aria-hidden="true" />{t('erase.restore')}</Button>}
            <Button size="sm" variant="ghost" aria-label={`${t('erase.action')} ${name}`} onClick={() => setErasing(record)}><Trash2 aria-hidden="true" />{t('erase.action')}</Button>
          </div>
        );
      })}
      {data.total > data.records.length && limit < 1_000 && (
        <div className="p-2 text-center"><Button size="sm" variant="ghost" onClick={() => setLimit(Math.min(1_000, limit * 5))}>{t('erase.more')}</Button></div>
      )}
      {erasing && <EraseRecord id={erasing.id} title={erasing.title} onClose={() => setErasing(undefined)} />}
    </SettingsSection>
  );
}
