import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Gauge, Globe, SearchCheck, Send, Trash2 } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import { CREDITS, DAILY } from '../../web/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { refreshAfterKeyChange } from '../keys-api';
import { settingsQuery, useSaveSettings } from '../settings-api';
import { useWebStatus, webChanged } from '../web-state';
import { FirecrawlTerms } from './firecrawl-terms';
import { KeysSection } from './keys-section';
import { Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const LIMITS = [20, DAILY.initial, 150, 500, DAILY.most];

/** Everything about the web in the chat: whether it is on, what leaves, what it may cost, the key, a test and the way out. */
export function WebSettings() {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const status = useWebStatus();
  const save = useSaveSettings();
  const [removing, setRemoving] = useState(false);
  const number = new Intl.NumberFormat(language);
  const { data } = status;
  const refresh = () => webChanged(client);
  const change = (values: Parameters<typeof save.mutate>[0]) => save.mutate(values, { onSuccess: refresh, onError: (failure) => toast.error(errorMessage(failure)) });
  const test = useMutation({
    mutationFn: () => api<{ results: number }>('/api/web/test', { method: 'POST' }),
    onSuccess: ({ results }) => toast.success(t(results ? 'web.set.works' : 'web.set.worksEmpty')),
    onError: (failure) => toast.error(errorMessage(failure)),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api('/api/web/remove', { method: 'POST' }),
    onSuccess: () => toast.success(t('web.set.removed')),
    onError: (failure) => toast.error(errorMessage(failure)),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: settingsQuery.queryKey }), refreshAfterKeyChange(client)]),
  });
  if (data?.elsewhere) return <SettingsSection id="web" title={t('web.set.title')}><p className="p-4 md:px-5 text-sm" data-web-elsewhere>{t('web.set.elsewhere')}</p></SettingsSection>;
  return (
    <>
      <SettingsSection id="web" title={t('web.set.title')} description={t('web.set.help')}>
        {status.error && <p className="p-4 md:px-5 text-destructive text-sm" role="alert">{errorMessage(status.error)}</p>}
        <FirecrawlTerms className="p-4 md:px-5 text-sm" />
        <p className="p-4 md:px-5 text-sm" data-web-studio>{t(data?.used ? 'webSwitch.kept' : 'web.studio')}</p>
        <Setting icon={Globe} label={t('web.set.on')} hint={t(data?.here ? 'web.set.here' : 'web.set.onHint')}>
          <Switch aria-label={t('web.set.on')} checked={Boolean(data?.on && !data.here)} disabled={!data || data.here || save.isPending} onCheckedChange={(on) => change({ 'web.enabled': on })} />
        </Setting>
        <div className="space-y-1 p-4 md:px-5 text-sm">
          <p className="flex items-center gap-2 font-medium"><Send aria-hidden="true" className="size-4 shrink-0" />{t('web.set.leaves')}</p>
          <ul className="list-disc space-y-1 pl-10 text-muted-foreground">
            <li>{t('web.set.leavesWords')}</li>
            <li>{t('web.set.leavesNever')}</li>
            <li>{t('web.set.leavesWho')}</li>
          </ul>
        </div>
        {data && <Setting icon={Gauge} label={t('web.set.daily')} hint={t('web.set.dailyHint', { search: CREDITS.search, page: CREDITS.page, used: number.format(data.today.credits), searches: number.format(data.today.searches), pages: number.format(data.today.pages) })}>
          <Select value={String(data.daily)} disabled={save.isPending} onValueChange={(value) => change({ 'web.dailyCredits': Number(value) })}>
            <SelectTrigger className="w-44" aria-label={t('web.set.daily')}><SelectValue placeholder={t('web.set.dailyChoose')} /></SelectTrigger>
            <SelectContent>
              {[...new Set([...LIMITS, data.daily])].sort((a, b) => a - b).map((value) => <SelectItem key={value} value={String(value)}>{t('web.set.credits', { n: number.format(value) })}</SelectItem>)}
            </SelectContent>
          </Select>
        </Setting>}
        <Setting icon={SearchCheck} label={t('web.set.test')} hint={t('web.set.testHint')}>
          <Button type="button" size="sm" variant="outline" disabled={!data?.on || data.here || test.isPending} onClick={() => test.mutate()}>{t(test.isPending ? 'web.set.testing' : 'web.set.testNow')}</Button>
        </Setting>
        <Setting icon={Trash2} label={t('web.set.remove')} hint={t('web.set.removeHint')}>
          <Button type="button" size="sm" variant="outline" disabled={!data || remove.isPending} onClick={() => setRemoving(true)}>{t('web.set.removeNow')}</Button>
        </Setting>
      </SettingsSection>
      <KeysSection provider="firecrawl" name="Firecrawl" description={t('web.set.key')} empty={t('web.set.noKey')} />
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('web.set.removeAsk')}</AlertDialogTitle>
            <AlertDialogDescription>{t('web.set.removeBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>{t('web.set.removeNow')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
