import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Activity, CircleAlert, CircleCheck, CircleHelp, Clock, Coins, Eraser, Eye, Gauge, KeyRound, Layers, ListChecks, MessagesSquare, RefreshCw, Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { Switch } from '@tuturuuu/ui/switch';
import { useEffect } from 'react';
import { termsOf } from '../../mind/readers';
import { AUTONOMY } from '../../mind/types';
import { useI18n } from '../i18n';
import { costStopped, DAILY_AMOUNTS, DAILY_REQUESTS } from '../improve-api';
import { mindStatusQuery, useMindAction, useMindSettings } from '../mind-api';
import { useModelName } from '../model-choice-api';
import { useSettingsNavigation } from '../settings-navigation';
import { dollars } from './budget-settings';
import { ChoiceRows } from './choice-rows';
import { CostStopped } from './cost-stopped';
import { Fact } from './icon-fact';
import { AllowKeyButton } from './key-access';
import { MemoryLink } from './learning-settings';
import { Loading } from './loading';
import { useRuns } from './model-runs';
import { More, Setting } from './setting-parts';
import { AskAgain, useReaders } from '../routes/explorer/import-next';
import { SettingsSection, showPart } from './settings-section';
import { GoogleSearchRow, ScopeRow } from './ai-scope';
import { BackgroundProjects } from './background-projects';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const DAILY = [1, 3, 5, 10, 20, 50, 100];
const NONE = 'none';
const STATES = {
  off: { icon: Clock, tone: undefined }, ready: { icon: CircleCheck, tone: 'good' },
  waiting: { icon: Clock, tone: undefined }, needs_model: { icon: CircleAlert, tone: 'warning' }, needs_key: { icon: KeyRound, tone: 'warning' }, first: { icon: Eye, tone: undefined }, ask: { icon: Eye, tone: 'warning' }, web: { icon: CircleAlert, tone: 'warning' },
} as const;

/** An amount for a day, or no limit. */
function Amounts({ label, value, disabled, onChange }: { label: string; value: number | null; disabled?: boolean; onChange: (value: number | null) => void }) {
  const { t, language } = useI18n();
  const all = [...new Set(value === null ? DAILY_AMOUNTS : [...DAILY_AMOUNTS, value])].sort((a, b) => a - b);
  return (
    <Select value={value === null ? NONE : String(value)} disabled={disabled} onValueChange={(next) => onChange(next === NONE ? null : Number(next))}>
      <SelectTrigger className="w-36" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>
        {all.map((n) => <SelectItem key={n} value={String(n)}>{dollars(n, language)}</SelectItem>)}
        <SelectItem value={NONE}>{t('auto.set.noLimit')}</SelectItem>
      </SelectContent>
    </Select>
  );
}

export function AutopilotSettings({ part }: { part?: string }) {
  const { t, language, errorMessage } = useI18n();
  const status = useQuery(mindStatusQuery);
  const save = useMindSettings();
  const action = useMindAction();
  const pages = useSettingsNavigation();
  const nameOf = useModelName(status.data?.ai.models.other);
  const runs = useRuns(status.data?.ai.models.other);
  const readers = useReaders(status.data?.ai.models);
  const ready = status.isSuccess;
  useEffect(() => { if (ready && part === 'limits') showPart(part); }, [part, ready]);
  if (status.error) return <p role="alert">{errorMessage(status.error)}</p>;
  if (!status.data) return <Loading />;
  const { settings, ai } = status.data;
  const amounts = [...new Set([...DAILY, settings.aiDaily])].sort((a, b) => a - b);
  const requests = [...new Set([...DAILY_REQUESTS, settings.everywhereUnpriced])].sort((a, b) => a - b);
  const state = STATES[ai.state];
  const { other } = ai.models;
  return (
    <>
      <SettingsSection id="autopilot" title={t('auto.set.title')} description={t('auto.set.hint')}
        action={<Button asChild size="sm" variant="outline"><Link to="/explorer/sources">{t('auto.open')}</Link></Button>}>
        <Setting icon={RefreshCw} label={t('auto.set.running')} hint={t('auto.set.runningHint')}>
          <Switch aria-label={t('auto.set.running')} checked={settings.running} disabled={save.isPending} onCheckedChange={(running) => save.mutate({ running })} />
        </Setting>
        <Setting icon={ListChecks} label={t('auto.set.log')}>
          <Button asChild size="sm" variant="outline"><Link to="/explorer/activity" search={{ show: 'lumen' }}>{t('auto.set.logOpen')}</Link></Button>
        </Setting>
        <MemoryLink />
      </SettingsSection>
      <SettingsSection title={t('auto.set.autonomy')}>
        <ChoiceRows label={t('auto.set.autonomy')} value={settings.autonomy} disabled={save.isPending} onChange={(autonomy) => save.mutate({ autonomy })}
          choices={AUTONOMY.map((value) => ({ value, title: t(`auto.level.${value}`), hint: t(`auto.level.${value}Hint`) }))} />
      </SettingsSection>
      <SettingsSection id="autopilot-ai" title={t('home.brief')}>
        <ScopeRow group="background" />
        <Setting icon={Sparkles} label={t('auto.set.ai')} hint={t('auto.set.aiHint')}>
          <Switch aria-label={t('auto.set.ai')} checked={settings.ai} disabled={save.isPending} onCheckedChange={(on) => save.mutate(on ? { ai: true, seen: termsOf(ai.models, settings) } : { ai: false })} />
        </Setting>
        {!settings.ai && readers.length > 0 && <ul className="space-y-1 p-4 text-muted-foreground text-sm md:px-5">{[t('home.briefProfile'), ...readers].map((line) => <li key={line}>{line}</li>)}</ul>}
        {settings.ai && ai.state !== 'off' && <Setting icon={Activity} label={t('auto.status')}>
          <Fact icon={state.icon} tone={state.tone} text={t(`auto.now.${ai.state}`)} tip={t(`auto.ai.${ai.state}`)} />
          {(ai.state === 'needs_model' || ai.state === 'web') && <Button size="sm" variant="outline" onClick={() => pages.open('models', 'ask')}>{t('models.choose')}</Button>}
          {ai.state === 'needs_key' && ai.provider && <AllowKeyButton provider={ai.provider} />}
        </Setting>}
        {ai.state === 'ask' && <div className="p-4 text-sm md:px-5"><AskAgain /></div>}
        <GoogleSearchRow />
        <Setting icon={MessagesSquare} label={t('auto.set.aiChats')} hint={t('auto.set.aiChatsHint')}>
          <Switch aria-label={t('auto.set.aiChats')} checked={settings.aiChats} disabled={!settings.ai || save.isPending} onCheckedChange={(on) => save.mutate({ aiChats: on })} />
        </Setting>
        <Setting icon={CircleHelp} label={t('auto.set.aiQuestions')} hint={<>{t('auto.set.aiQuestionsHint')}{other && <> {t('next.reader', { model: nameOf(other), place: t(`find.place.${runs(other)}`, { provider: other.label }) })}</>}</>}>
          <Switch aria-label={t('auto.set.aiQuestions')} checked={settings.aiQuestions} disabled={!settings.ai || !other || ai.state === 'ask' || save.isPending}
            onCheckedChange={(on) => save.mutate(on ? { aiQuestions: true, seen: termsOf(ai.models, settings) } : { aiQuestions: false })} />
        </Setting>
        <Setting icon={Gauge} label={t('auto.set.daily')}>
          {settings.ai && <span className="flex items-center gap-2 text-muted-foreground text-xs tabular-nums">
            <Progress className="h-1.5 w-16" value={100 * Math.min(1, ai.usedToday / ai.limit)} aria-label={t('auto.aiLabel')} aria-valuetext={`${ai.usedToday} / ${ai.limit}`} />
            {t('auto.set.used', { n: ai.usedToday })}
          </span>}
          <Select value={String(settings.aiDaily)} disabled={!settings.ai} onValueChange={(value) => save.mutate({ aiDaily: Number(value) })}>
            <SelectTrigger className="w-36" aria-label={t('auto.set.daily')}><SelectValue /></SelectTrigger>
            <SelectContent>{amounts.map((n) => <SelectItem key={n} value={String(n)}>{t('auto.set.passes', { n })}</SelectItem>)}</SelectContent>
          </Select>
        </Setting>
        <Setting icon={Coins} label={t('auto.set.dailyUsd')} hint={t('auto.set.dailyUsdHint')}>
          {(settings.ai || ai.spent > 0 || ai.unpriced > 0) && <span className="text-muted-foreground text-xs tabular-nums">{t('auto.set.used', { n: dollars(ai.spent, language) })}{ai.unpriced > 0 && ` · ${t('improve.unpriced', { n: ai.unpriced })}`}</span>}
          <Amounts label={t('auto.set.dailyUsd')} value={settings.aiDailyUsd} disabled={save.isPending} onChange={(aiDailyUsd) => save.mutate({ aiDailyUsd })} />
        </Setting>
        <div id="limits"><Setting icon={Layers} label={t('auto.set.everywhereUsd')} hint={t('auto.set.everywhereUsdHint')}>
          <span className="text-muted-foreground text-xs tabular-nums">{t('auto.set.used', { n: dollars(ai.everywhere.usd, language) })}</span>
          <Amounts label={t('auto.set.everywhereUsd')} value={settings.everywhereUsd} onChange={(everywhereUsd) => save.mutate({ everywhereUsd })} />
        </Setting>
        <Setting icon={CircleHelp} label={t('auto.set.everywhereUnpriced')} hint={t('auto.set.everywhereUnpricedHint')}>
          <span className="text-muted-foreground text-xs tabular-nums">{t('auto.set.used', { n: ai.everywhere.unpriced })}</span>
          <Select value={String(settings.everywhereUnpriced)} disabled={settings.everywhereUsd === null} onValueChange={(value) => save.mutate({ everywhereUnpriced: Number(value) })}>
            <SelectTrigger className="w-36" aria-label={t('auto.set.everywhereUnpriced')}><SelectValue /></SelectTrigger>
            <SelectContent>{requests.map((n) => <SelectItem key={n} value={String(n)}>{t('auto.set.passes', { n })}</SelectItem>)}</SelectContent>
          </Select>
        </Setting></div>
        {costStopped(status.data) && <CostStopped beside className="p-4 md:px-5" />}
        {settings.ai && <BackgroundProjects />}
        <More>
          <Setting icon={Eraser} label={t('auto.set.forget')} hint={t('auto.set.forgetHint')}>
            <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ path: 'forget' })}>{t('auto.set.forgetDo')}</Button>
          </Setting>
        </More>
      </SettingsSection>
    </>
  );
}
