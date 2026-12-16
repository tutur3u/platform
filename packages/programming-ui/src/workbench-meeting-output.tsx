'use client';

import {
  Check,
  ChevronDown,
  CircleAlert,
  Globe,
  ListChecks,
  Loader2,
  Sparkles,
  TerminalSquare,
  X,
} from '@tuturuuu/icons';
import type { MeetProgrammingTestCase } from '@tuturuuu/internal-api/meet-call';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';
import { classNames as cn } from './class-names';
import { WorkbenchFailureNotice } from './workbench-failure-notice';
import type { SaveState } from './workbench-layout';
import { WorkbenchOutput, type WorkbenchPreview } from './workbench-output';
import { WorkbenchRunSummary } from './workbench-run-summary';
import {
  type WorkbenchRunner,
  WorkbenchRunnerUnavailable,
} from './workbench-runner-unavailable';

export type WorkbenchTestRun = {
  submissionId: string;
  output: string;
  cases: MeetProgrammingTestCase[];
};

type SharedOutput = Parameters<typeof WorkbenchOutput>[0];
export type OutputTab = 'tests' | 'console' | 'preview';

function TestCount({ cases }: { cases: readonly MeetProgrammingTestCase[] }) {
  const t = useTranslations('programmingPlayground');
  const failed = cases.filter((item) => !item.passed).length;
  return (
    <span
      className={cn(
        'rounded-full px-1 text-[10px]',
        failed
          ? 'bg-calendar-bg-red text-dynamic-red'
          : 'bg-calendar-bg-green text-dynamic-green'
      )}
    >
      {failed
        ? t('testFailedCount', { count: failed })
        : t('testPassedCount', { count: cases.length })}
    </span>
  );
}

/** The last explicit save, beside the editor's own state. */
function SaveStatus({
  state,
  canTest,
}: {
  state: SaveState;
  canTest: boolean;
}) {
  const t = useTranslations('programmingPlayground');
  if (state === 'idle') return null;
  const failed = state === 'failed';
  const Icon = failed ? CircleAlert : Check;
  const label = t(
    failed ? 'checkpointFailed' : canTest ? 'checkpointSaved' : 'saved'
  );
  return (
    <span
      role={failed ? 'alert' : 'status'}
      title={label}
      className={cn(
        'flex min-w-0 items-center gap-1',
        failed && 'text-destructive'
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className={cn('truncate', !failed && '@max-lg:sr-only')}>
        {label}
      </span>
    </span>
  );
}

/**
 * The meeting workbench's status bar and, once expanded, its output. At rest
 * it is one thin row that still says how the last run ended; expanded, the
 * same row holds the output tabs.
 */
export function WorkbenchMeetingOutput({
  tab,
  onTab,
  disclosure,
  test,
  testing,
  canTest,
  selectedFailureIndex,
  onSelectFailure,
  failureLink,
  saved,
  connection,
  aside,
  preview,
  runner,
  ...output
}: Omit<SharedOutput, 'open' | 'onToggle' | 'embedded' | 'preview'> & {
  tab: OutputTab;
  onTab: (tab: OutputTab) => void;
  /** `toggle` is absent while something in the output must stay visible. */
  disclosure: { open: boolean; toggle?: () => void };
  test?: WorkbenchTestRun;
  testing: boolean;
  canTest: boolean;
  selectedFailureIndex?: number;
  onSelectFailure?: (index: number) => void;
  failureLink?: { index: number; line: number; jump: () => void };
  /** Absent for people who cannot save. */
  saved?: SaveState;
  connection?: 'connecting' | 'open' | 'offline';
  /** The editor's own status, at the end of the bar. */
  aside?: ReactNode;
  preview?: WorkbenchPreview;
  /** Set once Meet's runner reported it cannot take runs; the card stays above every tab. */
  runner?: WorkbenchRunner;
}) {
  const t = useTranslations('programmingPlayground');
  const id = useId();
  const { open } = disclosure;
  const tabs = [
    { value: 'tests', label: t('tests'), icon: ListChecks },
    { value: 'console', label: t('console'), icon: TerminalSquare },
    { value: 'preview', label: t('webPreview'), icon: Globe },
  ] as const;
  const failed = test?.cases.filter((item) => !item.passed) ?? [];
  const selectedFailure =
    failed.find((item) => item.index === selectedFailureIndex) ?? failed.at(0);
  const { view } = output;
  const offline = connection && connection !== 'open' ? connection : null;
  const progress = offline
    ? t(offline)
    : view.phase === 'waiting'
      ? t('runnerWaiting')
      : view.phase === 'starting'
        ? t('runnerStarting')
        : view.running || testing
          ? t('running')
          : null;
  // The open tab says it in place of its content, until it has content to show.
  const progressInTab =
    open &&
    !offline &&
    (tab === 'tests'
      ? testing
      : tab === 'console' && (view.running || !!view.phase) && !view.text);

  const tablist = open && (
    <div
      role="tablist"
      aria-label={t('outputPanes')}
      className="flex h-full min-w-0 items-center gap-0.5 overflow-x-auto"
    >
      {tabs.map(({ value, label, icon: Icon }, index) => (
        <button
          key={value}
          id={`${id}-${value}`}
          type="button"
          role="tab"
          aria-controls={`${id}-panel`}
          aria-selected={value === tab}
          tabIndex={value === tab ? 0 : -1}
          onClick={() => onTab(value)}
          onKeyDown={(event) => {
            const next =
              event.key === 'ArrowRight'
                ? (index + 1) % tabs.length
                : event.key === 'ArrowLeft'
                  ? (index + tabs.length - 1) % tabs.length
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? tabs.length - 1
                      : null;
            if (next === null) return;
            event.preventDefault();
            const target = tabs[next]!.value;
            onTab(target);
            event.currentTarget.ownerDocument
              .getElementById(`${id}-${target}`)
              ?.focus();
          }}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 font-semibold text-muted-foreground text-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-selected:bg-accent aria-selected:text-accent-foreground motion-reduce:transition-none"
        >
          <Icon className="hidden size-3.5 @lg:block" aria-hidden="true" />
          {label}
          {value === 'tests' && !!test?.cases.length && (
            <TestCount cases={test.cases} />
          )}
        </button>
      ))}
    </div>
  );

  const panel = open && (
    <>
      {runner && (
        <div className="shrink-0 p-2 pb-0">
          <WorkbenchRunnerUnavailable {...runner} />
        </div>
      )}
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${tab}`}
        className="flex min-h-0 flex-1 flex-col overflow-auto"
      >
        {tab === 'tests' ? (
          <div className="space-y-2 p-2">
            {testing ? (
              <p className="text-muted-foreground text-xs">{t('running')}</p>
            ) : test?.cases.length ? (
              <>
                <ul className="space-y-1">
                  {test.cases.map((item) => {
                    const Icon = item.passed ? Check : X;
                    const tone = item.passed
                      ? 'text-dynamic-green'
                      : 'text-dynamic-red';
                    const name = t('testCase', { index: item.index + 1 });
                    return (
                      <li key={item.index}>
                        {item.passed ? (
                          <div
                            className={`flex items-center gap-2 rounded-[var(--radius)] bg-calendar-bg-green px-2 py-1 font-mono text-xs ${tone}`}
                          >
                            <Icon
                              className="size-3.5"
                              aria-label={t('testPassed')}
                            />
                            {name}
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-pressed={selectedFailure?.index === item.index}
                            aria-label={`${name}, ${t('testFailed')}`}
                            onClick={() => onSelectFailure?.(item.index)}
                            className={`flex w-full items-center gap-2 rounded-[var(--radius)] bg-calendar-bg-red px-2 py-1 text-left font-mono text-xs aria-pressed:ring-1 aria-pressed:ring-current ${tone}`}
                          >
                            <Icon className="size-3.5" aria-hidden="true" />
                            {name}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {selectedFailure && (
                  <pre className="overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius)] border bg-muted/40 p-2 font-mono text-xs">
                    {[selectedFailure.stderr, selectedFailure.output]
                      .filter(Boolean)
                      .join('\n') || t('testFailed')}
                  </pre>
                )}
                {failureLink &&
                  selectedFailure?.index === failureLink.index && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-auto max-w-full whitespace-normal rounded-full bg-calendar-bg-purple text-dynamic-purple"
                      onClick={failureLink.jump}
                    >
                      <Sparkles className="size-3.5" />
                      {t('miraLinkedFailure', { line: failureLink.line })}
                    </Button>
                  )}
              </>
            ) : (
              <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
                {test?.output || t(canTest ? 'testsEmpty' : 'testsUnavailable')}
              </p>
            )}
            {output.failure && (
              <WorkbenchFailureNotice
                failure={output.failure}
                onRetry={output.onRetry}
                retrying={output.retrying}
              />
            )}
          </div>
        ) : tab === 'preview' && !preview ? (
          <div className="m-auto flex max-w-64 flex-col items-center gap-2 p-4 text-center">
            <Globe
              aria-hidden="true"
              className="size-5 text-muted-foreground"
            />
            <p className="text-muted-foreground text-xs">
              {t('webPreviewUnavailable')}
            </p>
          </div>
        ) : (
          <WorkbenchOutput
            {...output}
            run={tab === 'console' ? output.run : undefined}
            preview={tab === 'preview' ? preview : undefined}
            open
            onToggle={() => undefined}
            embedded
            runnerUnavailable={!!runner}
          />
        )}
      </div>
    </>
  );

  return (
    <section
      className={cn(
        'flex shrink-0 flex-col overflow-hidden border-t',
        open && 'h-2/5 min-h-40'
      )}
    >
      <div className="flex h-9 shrink-0 items-center gap-2 px-1.5 text-muted-foreground text-xs">
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="shrink-0"
          disabled={!disclosure.toggle}
          aria-expanded={open}
          aria-controls={`${id}-output`}
          onClick={disclosure.toggle}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn('size-3.5', !open && 'rotate-180')}
          />
          <span className={open ? 'sr-only' : undefined}>
            {t('outputPanes')}
          </span>
        </Button>
        {tablist}
        <output
          // The sandbox note speaks for the wait while it is showing.
          aria-live={view.slowStart ? 'off' : undefined}
          className={cn(
            'flex min-w-0 items-center gap-1',
            progressInTab && 'sr-only'
          )}
        >
          {progress && (
            <>
              <Loader2
                aria-hidden="true"
                className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
              />
              <span className="truncate">{progress}</span>
            </>
          )}
        </output>
        {!open && !progress && (
          <>
            {!!test?.cases.length && <TestCount cases={test.cases} />}
            {view.exitCode !== null && (
              <WorkbenchRunSummary
                exitCode={view.exitCode}
                durationMs={output.durationMs}
              />
            )}
          </>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-3 pr-1">
          {aside}
          {saved && <SaveStatus state={saved} canTest={canTest} />}
        </div>
      </div>
      <div
        id={`${id}-output`}
        hidden={!open}
        className={open ? 'flex min-h-0 flex-1 flex-col border-t' : undefined}
      >
        {panel}
      </div>
    </section>
  );
}
