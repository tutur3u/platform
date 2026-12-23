import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Activity, CircleAlert, CircleCheck, Clock, Eraser, Gauge, KeyRound, MessagesSquare, RefreshCw, Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { Switch } from '@tuturuuu/ui/switch';
import { AUTONOMY } from '../../mind/types';
import { useI18n } from '../i18n';
import { mindStatusQuery, useMindAction, useMindSettings } from '../mind-api';
import { useSettingsNavigation } from '../settings-navigation';
import { ChoiceRows } from './choice-rows';
import { Fact } from './icon-fact';
import { AllowKeyButton } from './key-access';
import { MemoryLink } from './learning-settings';
import { Loading } from './loading';
import { More, Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const DAILY = [1, 3, 5, 10, 20, 50, 100];
const STATES = {
  off: { icon: Clock, tone: undefined }, ready: { icon: CircleCheck, tone: 'good' },
  waiting: { icon: Clock, tone: undefined }, needs_model: { icon: CircleAlert, tone: 'warning' }, needs_key: { icon: KeyRound, tone: 'warning' },
} as const;

export function AutopilotSettings() {
  const { t, errorMessage } = useI18n();
  const status = useQuery(mindStatusQuery);
  const save = useMindSettings();
  const action = useMindAction();
  const pages = useSettingsNavigation();
  if (status.error) return <p role="alert">{errorMessage(status.error)}</p>;
  if (!status.data) return <Loading />;
  const { settings, ai } = status.data;
  const amounts = [...new Set([...DAILY, settings.aiDaily])].sort((a, b) => a - b);
  const state = STATES[ai.state];
  return (
    <>
      <SettingsSection id="autopilot" title={t('auto.set.title')} description={t('auto.set.hint')}
        action={<Button asChild size="sm" variant="outline"><Link to="/explorer/sources">{t('auto.open')}</Link></Button>}>
        <Setting icon={RefreshCw} label={t('auto.set.running')} hint={t('auto.set.runningHint')}>
          <Switch aria-label={t('auto.set.running')} checked={settings.running} disabled={save.isPending} onCheckedChange={(running) => save.mutate({ running })} />
        </Setting>
        <MemoryLink />
      </SettingsSection>
      <SettingsSection title={t('auto.set.autonomy')}>
        <ChoiceRows label={t('auto.set.autonomy')} value={settings.autonomy} disabled={save.isPending} onChange={(autonomy) => save.mutate({ autonomy })}
          choices={AUTONOMY.map((value) => ({ value, title: t(`auto.level.${value}`), hint: t(`auto.level.${value}Hint`) }))} />
      </SettingsSection>
      <SettingsSection id="autopilot-ai" title={t('home.brief')}>
        <Setting icon={Sparkles} label={t('auto.set.ai')} hint={t('auto.set.aiHint')}>
          <Switch aria-label={t('auto.set.ai')} checked={settings.ai} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ ai: on })} />
        </Setting>
        {settings.ai && ai.state !== 'off' && <Setting icon={Activity} label={t('auto.status')}>
          <Fact icon={state.icon} tone={state.tone} text={t(`auto.now.${ai.state}`)} tip={t(`auto.ai.${ai.state}`)} />
          {ai.state === 'needs_model' && <Button size="sm" variant="outline" onClick={() => pages.open('models', 'ask')}>{t('models.choose')}</Button>}
          {ai.state === 'needs_key' && ai.provider && <AllowKeyButton provider={ai.provider} />}
        </Setting>}
        <Setting icon={MessagesSquare} label={t('auto.set.aiChats')} hint={t('auto.set.aiChatsHint')}>
          <Switch aria-label={t('auto.set.aiChats')} checked={settings.aiChats} disabled={!settings.ai || save.isPending} onCheckedChange={(on) => save.mutate({ aiChats: on })} />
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
        <More>
          <Setting icon={Eraser} label={t('auto.set.forget')} hint={t('auto.set.forgetHint')}>
            <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ path: 'forget' })}>{t('auto.set.forgetDo')}</Button>
          </Setting>
        </More>
      </SettingsSection>
    </>
  );
}
