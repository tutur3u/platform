import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useState } from 'react';
import type { MadeLink, Organization } from '../../profile/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';
import { useMindChanged } from '../mind-api';
import { unlinkedQuery } from '../routes/profile/organization-api';
import { RecordLink } from './record-link';

const FIRST = 5;

/** What was just done, with its Undo at the same place. A message at the bottom of the screen cannot be pressed while a window is open. */
export function DoneLine({ children, busy, onUndo }: { children: ReactNode; busy: boolean; onUndo: () => void }) {
  const { t } = useI18n();
  return (
    <div role="status" className="flex min-w-0 flex-wrap items-center gap-x-2 rounded-lg bg-muted/50 px-3 py-1.5 text-sm">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</span>
      <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" disabled={busy} onClick={onUndo}>{t('app.undo')}</Button>
    </div>
  );
}

/** Contacts and projects that name an organization and are not linked to it: one button links them all, and Undo takes the links back. */
export function OrganizationLinks({ organization: { id, name } }: { organization: Organization }) {
  const { t, errorMessage } = useI18n();
  const { data } = useQuery(unlinkedQuery(id));
  const client = useQueryClient();
  const changed = useMindChanged();
  const [all, setAll] = useState(false);
  const [made, setMade] = useState<MadeLink[]>();
  const settle = () => Promise.all([changed(), client.invalidateQueries({ queryKey: unlinkedQuery(id).queryKey })]);
  const onError = (error: unknown) => { toast.error(errorMessage(error)); void settle(); };
  const path = `/api/profile/organizations/${id}/links`;
  const undo = useMutation({ mutationFn: (links: MadeLink[]) => api(`${path}/undo`, { method: 'POST', body: { made: links } }), onSettled: () => setMade(undefined), onSuccess: async () => { await settle(); toast.success(t('mind.undone')); }, onError });
  const link = useMutation({
    mutationFn: (records: string[]) => api<{ made: MadeLink[] }>(path, { method: 'POST', body: { records } }),
    onSuccess: async (result) => { await settle(); setMade(result.made); }, onError,
  });
  const items = data?.items ?? [];
  const busy = link.isPending || undo.isPending;
  const done = made ? <DoneLine busy={busy} onUndo={() => undo.mutate(made)}>{t(counted('unlinked.done', made.length), { n: made.length, name: name || t('records.untitled') })}</DoneLine> : null;
  if (!items.length) return done;
  return (<>
    {done}
    <div className="space-y-2 rounded-lg border border-dashed p-3">
      <p className="text-sm">{t(counted('unlinked.found', data!.total), { n: data!.total })}</p>
      <ul className="space-y-1 text-sm">{(all ? items : items.slice(0, FIRST)).map((record) => <li key={record.id} className="flex min-w-0"><RecordLink record={record} /></li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => link.mutate(items.map((record) => record.id))}><Link2 aria-hidden="true" />{t(counted('unlinked.link', items.length), { n: items.length })}</Button>
        {!all && items.length > FIRST && <Button type="button" size="sm" variant="ghost" onClick={() => setAll(true)}>{t('timeline.more', { n: items.length - FIRST })}</Button>}
      </div>
    </div>
  </>);
}
