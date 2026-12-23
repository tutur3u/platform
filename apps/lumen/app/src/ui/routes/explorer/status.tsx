import { Progress } from '@tuturuuu/ui/progress';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import type { FileState, Phase } from '../../../mind/types';
import { ApiError } from '../../api';
import { AllowKeyButton } from '../../components/key-access';
import { Loading } from '../../components/loading';
import { WorkIcon } from '../../components/work-icon';
import { useI18n } from '../../i18n';
import { percentDone } from '../../lib/work-view';
import { useDates } from '../../components/date-text';
import { mindStatusQuery, overviewQuery, sourcesQuery } from '../../mind-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { useWork, useWorkWords } from '../../work-api';

export const Dot = ({ color, className }: { color: string; className?: string }) =>
  <svg aria-hidden="true" viewBox="0 0 8 8" className={cn('size-2 shrink-0', className)}><circle cx={4} cy={4} r={4} fill={color} /></svg>;

/** Whether Autopilot is working right now, as a dot next to its state. */
export function PhaseDot({ phase }: { phase: Phase }) {
  const busy = phase !== 'idle' && phase !== 'paused';
  return <Dot color={phase === 'paused' ? 'var(--muted-foreground)' : 'var(--success)'} className={busy ? 'motion-safe:animate-pulse' : undefined} />;
}

/** What Lumen is doing, in one line on Home, in the same words as the sign in the sidebar. */
export function StatusPill() {
  const { first, files, sign, known } = useWork();
  const { t, title, detail, quiet } = useWorkWords();
  if (!known && !first) return null;
  const more = first && detail(first);
  return (
    <Link to="/explorer" search={{ autopilot: true }}
      className="inline-flex max-w-full items-center gap-2 rounded-2xl border bg-card px-3 py-1.5 text-sm hover:border-ring">
      <WorkIcon sign={sign} percent={first && percentDone(first)} />
      {/* Only what is done is read out by itself. The numbers would interrupt every second. */}
      <span role="status" className={cn('min-w-0', more && 'truncate')}>{first ? title(first) : sign === 'done' ? t('work.done') : quiet(files)}</span>
      {more && <span className="min-w-0 text-muted-foreground tabular-nums">{more}</span>}
    </Link>
  );
}

const STATES: FileState[] = ['done', 'skipped', 'failed', 'missing'];
const TONES: Record<FileState, string> = { done: 'var(--chart-1)', skipped: 'var(--muted-foreground)', failed: 'var(--destructive)', missing: 'var(--warning)' };

/** Files by state. `compact` leaves the bar out when every file is in the same one. */
export function FileStates({ files, compact = false }: { files: Record<FileState, number>; compact?: boolean }) {
  const { t } = useI18n();
  const total = STATES.reduce((sum, state) => sum + files[state], 0);
  let x = 0;
  const bars = STATES.filter((state) => files[state] > 0).map((state) => {
    // A single file among thousands is still wide enough to see.
    const bar = { state, x, width: Math.max(1, files[state] / total * 100) };
    x += bar.width;
    return bar;
  });
  return (
    <div className="space-y-2">
      {(!compact || bars.length > 1) && <svg aria-hidden="true" viewBox="0 0 100 2" preserveAspectRatio="none" className="h-2 w-full rounded-full bg-muted">
        {bars.map(({ state, x, width }) => <rect key={state} x={x} width={width} height={2} fill={TONES[state]} />)}
      </svg>}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
        {STATES.filter((state) => files[state] > 0 || state === 'done').map((state) => <li key={state} className="flex items-center gap-1.5">
          <Dot color={TONES[state]} />{t(`auto.file.${state}`)} <span className="text-foreground tabular-nums">{files[state]}</span>
        </li>)}
      </ul>
    </div>
  );
}

export function StatusView() {
  const { t, language, errorMessage } = useI18n();
  const dates = useDates();
  const status = useQuery(mindStatusQuery);
  const overview = useQuery(overviewQuery);
  const sources = useQuery(sourcesQuery);
  const settings = useSettingsNavigation();
  if (status.error) return <p role="alert">{errorMessage(status.error)}</p>;
  if (!status.data) return <Loading />;
  const { phase, current, done, total, lastPass, nextPassAt, ai } = status.data;
  const files = { done: 0, skipped: 0, failed: 0, missing: 0 };
  for (const source of sources.data?.sources ?? []) for (const state of STATES) files[state] += source.files[state];
  const totals = overview.data?.totals;
  const tiles = [
    { label: t('auto.readLabel'), value: (totals?.files ?? 0).toLocaleString(language) },
    { label: t('auto.linkedLabel'), value: totals ? `${totals.linked.toLocaleString(language)} / ${totals.records.toLocaleString(language)}` : '0' },
    { label: t('auto.took'), value: lastPass ? t('auto.seconds', { n: (lastPass.ms / 1000).toLocaleString(language, { maximumFractionDigits: 1 }) }) : '–' },
    { label: t('auto.aiLabel'), value: ai.state === 'off' ? t('auto.aiOff') : `${ai.usedToday} / ${ai.limit}` },
  ];
  return (
    <div className="space-y-5">
      <div className="space-y-4">
        {total > 0 && phase !== 'idle' && <div className="space-y-1.5">
          <Progress value={total ? (100 * done) / total : 0} aria-label={t(`auto.phase.${phase}`)} />
          <p className="flex justify-between gap-3 text-muted-foreground text-sm"><span className="truncate">{current}</span><span className="shrink-0 tabular-nums">{t('auto.progress', { done, total })}</span></p>
        </div>}
        <p className="text-muted-foreground text-sm">
          {lastPass ? t('auto.last', { time: dates.full(lastPass.at, 'minutes'), read: lastPass.read, linked: lastPass.linked }) : t('auto.unchecked')}
          {nextPassAt && nextPassAt > Date.now() ? ` ${t('auto.next', { time: dates.full(nextPassAt, 'minutes') })}` : ''}
        </p>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map(({ label, value }) => <div key={label} className="rounded-lg bg-muted p-3"><dt className="text-muted-foreground text-xs">{label}</dt><dd className="mt-1 font-semibold text-xl">{value}</dd></div>)}
        </dl>
        <p className="text-muted-foreground text-sm">{ai.lastError ? errorMessage(new ApiError(ai.lastError)) : t(`auto.ai.${ai.state}`)}</p>
        {ai.state === 'needs_key' && ai.provider && <AllowKeyButton provider={ai.provider} />}
      </div>
      <section className="space-y-2">
        <h3 className="font-medium text-sm">{t('auto.health')}</h3>
        <FileStates files={files} />
      </section>
      <Button size="sm" variant="outline" onClick={() => settings.open('autopilot')}>{t('auto.settings')}</Button>
    </div>
  );
}
