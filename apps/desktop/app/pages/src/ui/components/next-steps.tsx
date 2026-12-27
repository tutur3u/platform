import { useNavigate } from '@tanstack/react-router';
import { AlarmClock, BookOpen, Cake, CalendarClock, CircleAlert, CopyCheck, FolderInput, Lightbulb, Link2, Repeat, Target, Unlink, UserRound, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import type { NextStep } from '../../mind/types';
import { openBubble } from '../bubble';
import { useI18n } from '../i18n';
import { LINKED } from '../lib/explorer-query';
import { useStepActions } from '../lib/use-step-actions';
import { useSettingsNavigation } from '../settings-navigation';
import { BirthdayText } from './birthday';
import { DateText, useDates } from './date-text';
import { RecordLink } from './record-link';
import { SetDate, Small } from './record-guidance-row';
import { settles } from '../lib/list-motion';

const ICONS = {
  profile: UserRound, source: FolderInput, overdue: AlarmClock, soon: CalendarClock, repeat: Repeat, birthday: Cake, goal: Target, links: Link2,
  duplicates: CopyCheck, failed: CircleAlert, unlinked: Unlink, suggested: Lightbulb, facts: BookOpen,
};

/** The steps without a date. Dated work and birthdays have the actions of their record. */
type Doing = Exclude<NextStep['kind'], 'overdue' | 'soon' | 'birthday'>;
/** Steps with a number in their text. Each has words of its own for one. */
const COUNTED = ['links', 'duplicates', 'failed', 'facts'] as const;

export function NextSteps({ steps }: { steps: NextStep[] }) {
  const { t } = useI18n();
  const dates = useDates();
  const navigate = useNavigate();
  const settings = useSettingsNavigation();
  const { apply, dismiss, busy } = useStepActions();
  const open = (step: NextStep) => {
    if (step.record) return void navigate({ to: '/c/$collectionId', params: { collectionId: step.record.collectionId }, search: { record: step.record.id } });
    if (step.kind === 'profile') return settings.open('profile');
    if (step.kind === 'source' || step.kind === 'failed') return void navigate({ to: '/explorer/sources', search: { source: step.source } });
    if (step.kind === 'links') return void navigate({ to: '/graph', search: { view: 'links', review: 'connect' } });
    if (step.kind === 'unlinked') return void navigate({ to: '/explorer', search: { f: { [LINKED]: { in: ['false'] } } } });
    if (step.kind === 'duplicates') return void navigate({ to: '/graph', search: { view: 'links', review: 'duplicate' } });
    openBubble(step.title);
  };
  /** What the button does, where opening the step from its name shows something else. */
  const act = (step: NextStep) => step.kind === 'unlinked' ? void navigate({ to: '/graph', search: { view: 'links' } }) : open(step);
  if (!steps.length) return <p className="grid min-h-24 place-content-center text-muted-foreground text-sm">{t('home.stepsDone')}</p>;
  return (
    <ul ref={settles} className="-my-2.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(27rem,30%)),1fr))] gap-x-8 overflow-hidden">
      {steps.map((step) => {
        const { kind, fact, record } = step;
        const Icon = ICONS[kind];
        const values = { title: step.title || t('records.untitled'), n: step.count, when: step.date ? dates.full(step.date) : '' };
        const counted = step.count === 1 ? COUNTED.find((item) => item === kind) : undefined;
        const name = t(counted ? `step.${counted}One` : `step.${kind}`, values);
        const why = counted === 'links' || counted === 'failed' ? t(`step.${counted}WhyOne`) : kind === 'suggested' ? '' : t(`step.${kind}Why`, values);
        const [before, after] = fact ? t('guidance.due', { when: '\n' }).split('\n') : [];
        return (
          <li key={step.key} className="-mt-px flex min-w-0 items-start gap-3 border-t py-2.5 text-sm">
            <Icon aria-hidden={kind !== 'suggested' || undefined} role={kind === 'suggested' ? 'img' : undefined} aria-label={kind === 'suggested' ? t('step.suggestedWhy') : undefined} className={`mt-0.5 size-4 shrink-0 ${kind === 'overdue' || kind === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`} />
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
              <div className="min-w-48 flex-1 [overflow-wrap:anywhere]">
                <button type="button" onClick={() => open(step)} title={name} className={cn('rounded-sm text-left font-medium hover:underline', kind !== 'suggested' && 'line-clamp-2')}>{name}</button>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
                  {(fact || why) && <span>{kind === 'birthday' ? <BirthdayText value={fact!.value!} /> : fact ? <>{before}<DateText value={fact.date} />{after}</> : why}</span>}
                  {step.about && <RecordLink record={step.about} className="font-normal" />}
                  {step.goal && <span className="inline-flex items-start gap-1.5"><Target aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span><span className="sr-only">{t('home.goal')}: </span>{step.goal}</span></span>}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {!fact && <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" onClick={() => act(step)}>{t(`step.${kind as Doing}Do`)}</Button>}
                {kind === 'birthday' && fact && record && <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={busy}
                  onClick={() => apply(record.id, { do: 'task', title: t('guidance.task.birthday', { title: values.title }), due: fact.date, keys: [fact.key] }, t('guidance.taskAdded'))}>{t('guidance.addTask')}</Button>}
                {fact?.task && record && <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={busy}
                  onClick={() => apply(record.id, { do: 'set', record: record.id, field: 'done', value: true }, t('guidance.markedDone', { name }))}>{t('guidance.markDone')}</Button>}
                {fact?.field && record && <SetDate value={fact.date} icon={fact.task} disabled={busy}
                  onSave={(value) => apply(record.id, { do: 'set', record: record.id, field: fact.field, value }, t('guidance.dateSet'))} />}
                <Small label={`${t('mind.later')}: ${name}`} hint={t('mind.later')} disabled={busy} onClick={() => dismiss(step)}><X aria-hidden="true" /></Small>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
