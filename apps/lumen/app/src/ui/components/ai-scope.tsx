import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Folder, Globe, KeyRound, Laptop, Plug, Search, Sparkles, TriangleAlert, Wallet } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import type { AiScope, MainChoice } from '../../server/shared-routes';
import type { SharedGroup } from '../../shared/settings';
import { api } from '../api';
import { useI18n } from '../i18n';
import { removalNotice } from '../key-removal';
import { embeddingsQuery } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import { KeyEditDialog } from './key-edit-dialog';
import { workspacesQuery } from './project-settings';
import { IconChoices, Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import { QuietLine } from './quiet-line';

const scopeQuery = queryOptions({ queryKey: ['ai-scope'], queryFn: () => api<AiScope>('/api/ai-scope') });
const mainQuery = queryOptions({ queryKey: ['ai-main'], queryFn: () => api<MainChoice>('/api/ai-main') });
const ICONS = { models: Boxes, index: Search, background: Sparkles, budget: Wallet } as const;
type Change = { group: SharedGroup; own: boolean } | { key: string; own: boolean } | { here: boolean } | { programs: boolean };

function useScope() {
  const client = useQueryClient();
  const { errorMessage } = useI18n();
  const scope = useQuery(scopeQuery).data;
  const change = useMutation({
    mutationFn: async (changes: Change[]) => { for (const body of changes) client.setQueryData(scopeQuery.queryKey, await api<AiScope>('/api/ai-scope', { method: 'PUT', body })); },
    onError: (error) => toast.error(errorMessage(error)),
    // Every page shows something that rests on these choices. The next press does not wait for all of them.
    onSettled: () => { void client.invalidateQueries(); },
  });
  return { scope, change };
}

/** Where a choice counts: everywhere, or in this project alone, one press apart. */
export function ScopeRow(props: { group: SharedGroup } | { provider: string }) {
  const { t } = useI18n();
  const { scope, change } = useScope();
  const group = 'group' in props ? props.group : undefined;
  const provider = 'provider' in props ? props.provider : undefined;
  if (!scope || (!scope.settled && !group)) return null;
  const own = group ? scope.groups[group] : scope.keys[provider!] ?? false;
  const here = group === 'models' && scope.here;
  const label = t(group ? `scope.${group}` : 'scope.key');
  const hint = !scope.settled ? t('scope.unsettledHint') : here ? t('scope.hereHint') : own ? t(group ? 'scope.ownHint' : 'scope.keyOwnHint') : t(group === 'background' ? 'scope.backgroundHint' : 'scope.defaultHint');
  const set = (value: 'default' | 'own' | 'here') => change.mutate(value === 'here' ? [{ here: true }]
    : [...(here ? [{ here: false }] : []), group ? { group, own: value === 'own' } : { key: provider!, own: value === 'own' }]);
  return (
    <Setting icon={group ? ICONS[group] : KeyRound} label={label} hint={group === 'index' ? `${hint} ${t('scope.indexHint')}` : hint}>
      <IconChoices label={`${label}: ${t('scope.title')}`} value={here ? 'here' : own ? 'own' : 'default'} disabled={change.isPending} onChange={set} choices={[
        ...(scope.settled ? [{ value: 'default' as const, label: t('scope.default'), icon: Globe }] : []),
        { value: 'own', label: t('scope.own'), icon: Folder },
        ...(group === 'models' ? [{ value: 'here' as const, label: t('scope.here'), icon: Laptop }] : []),
      ]} />
    </Setting>
  );
}

/** In a project that stays on this Mac, connected programs are refused until the person allows them here. */
function ProgramsRow() {
  const { t } = useI18n();
  const { scope, change } = useScope();
  if (!scope?.here) return null;
  return (
    <Setting icon={Plug} label={t('scope.programs')} hint={t('scope.programsHint')}>
      <Switch aria-label={t('scope.programs')} checked={scope.programs} disabled={change.isPending} onCheckedChange={(programs) => change.mutate([{ programs }])} />
    </Setting>
  );
}

/** Beside the switch for background AI: the search with Google that this switch does not stop, while there is one. */
export function GoogleSearchRow() {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const index = useQuery(embeddingsQuery).data;
  // The first index with Google is `next` until it is complete, and most is sent then. Without an agreement nothing goes there.
  if (![index, index?.next].some((item) => item?.provider === 'google' && item.reason !== 'embeddings_consent_required')) return null;
  return (
    <Setting icon={Search} label={t('scope.google')} hint={t('scope.googleHint')}>
      <Button size="sm" variant="outline" aria-label={`${t('first.change')}: ${t('scope.google')}`} onClick={() => settings.open('models')}>{t('first.change')}</Button>
    </Setting>
  );
}

/** The project's own key cannot be read. Nothing takes its place until the person enters it again or goes back to the default. */
export function LostKey({ provider, name }: { provider: string; name: string }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const { scope, change } = useScope();
  const [entering, setEntering] = useState(false);
  const why = scope?.lost[provider];
  const close = () => { setEntering(false); void client.invalidateQueries({ queryKey: scopeQuery.queryKey }); };
  if (!why) return null;
  return (
    <Setting icon={TriangleAlert} label={t('keys.lost')} hint={t(why === 'record' ? 'keys.lostRecordHint' : 'keys.lostHint')}>
      <div className="flex flex-wrap gap-2">
        {why === 'file' && <Button size="sm" className="h-auto min-h-8 whitespace-normal" onClick={() => setEntering(true)}>{t('keys.lostAgain')}</Button>}
        {scope.settled && <Button size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal" disabled={change.isPending} onClick={() => change.mutate([{ key: provider, own: false }])}>{t('keys.lostDefault')}</Button>}
      </div>
      <KeyEditDialog mode={entering ? 'again' : null} provider={provider} slot={{ id: 'default', label: '' }} label={name} onClose={close} />
    </Setting>
  );
}
/** Whether that is so, for what stands beside it. */
export const useLostKey = (provider: string) => Boolean(useScope().scope?.lost[provider]);

/** Whether the key used here is the one for all projects, and there is more than one. */
export function useSharedKey(provider: string) {
  const { scope } = useScope();
  const projects = useQuery(workspacesQuery).data?.workspaces.flatMap((workspace) => workspace.projects) ?? [];
  return Boolean(scope?.settled && !scope.keys[provider] && projects.length > 1);
}

/** A key this project saved before it used the default. It stays until the person removes it. */
export function OlderKey({ provider }: { provider: string }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const { scope } = useScope();
  const remove = useMutation({
    mutationFn: () => api(`/api/keys/${encodeURIComponent(provider)}/older`, { method: 'DELETE' }),
    onSuccess: (result) => { const notice = removalNotice(result); if (notice) toast.warning(t(notice), { duration: 20_000 }); else toast.success(t('keys.olderRemoved')); },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => Promise.all([['ai-scope'], ['keys']].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
  if (!scope?.older.includes(provider)) return null;
  return (
    <Setting icon={KeyRound} label={t('keys.older')} hint={t('keys.olderHint')}>
      <Button size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal" disabled={remove.isPending} onClick={() => remove.mutate()}>{t('keys.olderRemove')}</Button>
    </Setting>
  );
}

export function ScopeSection() {
  const { t } = useI18n();
  return <SettingsSection id="scope" title={t('scope.title')}><ScopeRow group="models" /><ProgramsRow /><ScopeRow group="index" /></SettingsSection>;
}

/** One quiet line after an update: the first project had a model, so its choices are the default now. It goes away once seen. */
export function DefaultMadeLine() {
  const { t } = useI18n();
  const client = useQueryClient();
  const settings = useSettingsNavigation();
  const project = useQuery(mainQuery).data?.made;
  const seen = useMutation({
    mutationFn: () => api('/api/ai-main/seen', { method: 'POST' }),
    onSettled: () => client.invalidateQueries({ queryKey: mainQuery.queryKey }),
  });
  if (!project || !seen.isIdle) return null;
  return <QuietLine action={t('main.open')} onAction={() => settings.open('models')} onClose={() => seen.mutate()}>{t('main.made', { project })}</QuietLine>;
}

/** Asked once, and only when Lumen cannot tell whose choices are meant for every project. */
export function MainQuestion() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const choices = useQuery(mainQuery).data?.choices ?? [];
  const undo = useMutation({
    mutationFn: () => api('/api/ai-main', { method: 'POST', body: { undo: true } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => client.invalidateQueries(),
  });
  const choose = useMutation({
    mutationFn: (project: string | null) => api('/api/ai-main', { method: 'POST', body: { project } }),
    onSuccess: () => toast.success(t('main.done'), { duration: 20_000, action: { label: t('app.undo'), onClick: () => undo.mutate() } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => client.invalidateQueries(),
  });
  if (!choices.length) return null;
  return (
    <SettingsSection id="main-project" title={t('main.title')} description={t('main.hint')}>
      <div className="flex flex-wrap gap-2 p-4 md:px-5">
        {choices.map(({ id, name, workspace }) => <Button key={id} size="sm" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal wrap-anywhere" disabled={choose.isPending} onClick={() => choose.mutate(id)}>{name} · {workspace}</Button>)}
        <Button size="sm" variant="ghost" disabled={choose.isPending} onClick={() => choose.mutate(null)}>{t('main.none')}</Button>
      </div>
    </SettingsSection>
  );
}
