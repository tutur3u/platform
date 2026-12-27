import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Folder } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import { termsOf } from '../../mind/readers';
import type { MindStatus } from '../../mind/types';
import type { MainChoice } from '../../server/shared-routes';
import { api } from '../api';
import { useI18n } from '../i18n';
import { Terms } from '../routes/explorer/import-next';
import { Setting } from './setting-parts';

const offQuery = queryOptions({ queryKey: ['ai-off'], queryFn: () => api<MainChoice>('/api/ai-off') });

/** The other projects in which background AI is off. Turning it on for all does not reach them, so each has a switch of its own, which first says what a yes means there. */
export function BackgroundProjects() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const projects = useQuery(offQuery).data?.choices ?? [];
  const [asked, setAsked] = useState<{ id: string; name: string; status: MindStatus }>();
  const failed = (error: unknown) => toast.error(errorMessage(error));
  const look = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => ({ id, name, status: await api<MindStatus>('/api/mind/status', { project: id }) }),
    onSuccess: setAsked,
    onError: failed,
  });
  const start = useMutation({
    mutationFn: ({ id, status }: { id: string; status: MindStatus }) => api('/api/mind/settings', { method: 'PUT', project: id, body: { ai: true, seen: termsOf(status.ai.models, status.settings) } }),
    onError: failed,
    onSettled: () => client.invalidateQueries({ queryKey: ['ai-off'] }),
  });
  if (!projects.length) return null;
  const ready = Boolean(asked?.status.ai.models.other);
  return (
    <div className="border-t">
      <p className="px-4 pt-3 text-muted-foreground text-sm md:px-5">{t('scope.offIn')}</p>
      <ul className="max-h-72 overflow-y-auto" aria-label={t('scope.offIn')}>
        {projects.map(({ id, name, workspace }) => <li key={id}><Setting icon={Folder} label={name} hint={workspace}>
          <Switch aria-label={t('scope.turnOnIn', { project: name })} checked={false} disabled={look.isPending || start.isPending} onCheckedChange={() => look.mutate({ id, name })} />
        </Setting></li>)}
      </ul>
      <AlertDialog open={asked !== undefined} onOpenChange={(open) => { if (!open) setAsked(undefined); }}>
        {asked && <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{t('scope.turnOnTitle', { project: asked.name })}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-start wrap-anywhere">{ready ? <Terms ai={asked.status.ai} settings={asked.status.settings} /> : <p>{t('next.needsModel')}</p>}</div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            {ready && <AlertDialogAction onClick={() => start.mutate(asked)}>{t('next.start')}</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>}
      </AlertDialog>
    </div>
  );
}
