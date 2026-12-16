'use client';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  TerminalSquare,
  X,
} from '@tuturuuu/icons';
import { PLAYGROUND_STDIN_MAX_LENGTH } from '@tuturuuu/types/primitives/playgrounds';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { classNames as cn } from './class-names';
import type { WorkbenchFailure } from './workbench-errors';
import { WorkbenchFailureNotice } from './workbench-failure-notice';
import {
  type OutputView,
  previewPort,
  type SaveState,
} from './workbench-layout';
import { WorkbenchRunSummary } from './workbench-run-summary';

export interface WorkbenchPreview {
  port: string;
  onPort: (value: string) => void;
  url: (port: number) => string;
  onClose: () => void;
}

export interface WorkbenchRunInput {
  command: string;
  onCommand: (value: string) => void;
  stdin: string;
  onStdin: (value: string) => void;
  editable: boolean;
}

function CommandField({
  run,
  className,
}: {
  run: WorkbenchRunInput;
  className?: string;
}) {
  const t = useTranslations('programmingPlayground');
  return (
    <div className={cn('flex min-w-0 items-center gap-1.5', className)}>
      <span
        aria-hidden="true"
        className="font-mono text-muted-foreground text-xs"
      >
        $
      </span>
      <Input
        aria-label={t('command')}
        placeholder={t('command')}
        value={run.command}
        disabled={!run.editable}
        spellCheck={false}
        onChange={(event) => run.onCommand(event.target.value)}
        className="h-8 min-w-0 flex-1 rounded-full font-mono text-xs"
      />
    </div>
  );
}

/**
 * The console: the full run command, optional stdin, the real output (or an
 * explicit empty state), the run summary and a failure that names its step.
 * Learn's standalone playground shows it as a collapsible bottom panel with
 * the command in its header. Meetings embed it in the output tabs, where the
 * command and stdin share one disclosure and the status bar owns the save state.
 */
export function WorkbenchOutput({
  open,
  onToggle,
  view,
  save,
  failure = null,
  onRetry,
  retrying = false,
  durationMs,
  run,
  preview,
  embedded = false,
  runnerUnavailable = false,
}: {
  open: boolean;
  onToggle: () => void;
  view: OutputView;
  save: SaveState;
  failure?: WorkbenchFailure | null;
  onRetry?: () => void;
  retrying?: boolean;
  /** Wall time of a run this browser started, once it finished. */
  durationMs?: number | null;
  /** Absent for Learn problems and viewers; the command and stdin belong to the playground run. */
  run?: WorkbenchRunInput;
  preview?: WorkbenchPreview;
  embedded?: boolean;
  /** A card above already says runs are unavailable, so no "output appears here" promise. */
  runnerUnavailable?: boolean;
}) {
  const t = useTranslations('programmingPlayground');
  const inputId = useId();
  // Standalone: the stdin field. Embedded: the command and stdin together.
  const [inputOpen, setInputOpen] = useState(false);
  const port = preview ? previewPort(preview.port) : null;
  const running = view.running || !!view.phase;
  const runningLabel = t(
    view.phase === 'waiting'
      ? 'runnerWaiting'
      : view.phase === 'starting'
        ? 'runnerStarting'
        : 'running'
  );
  const status = running
    ? runningLabel
    : save === 'failed'
      ? t('saveFailed')
      : save === 'saved'
        ? t('saved')
        : null;
  const statusLine = status && (
    <output
      // The sandbox note speaks for the wait; the runner label stays quiet then.
      aria-live={view.slowStart ? 'off' : undefined}
      className={cn(
        'truncate text-xs',
        save === 'failed' && !running
          ? 'text-destructive'
          : 'text-muted-foreground'
      )}
    >
      {status}
    </output>
  );
  const previewControls = preview && (
    <div className="flex shrink-0 items-center gap-1">
      <Input
        aria-label={t('previewPort')}
        placeholder={t('previewPort')}
        value={preview.port}
        onChange={(event) => preview.onPort(event.target.value)}
        className="h-8 w-24 rounded-full font-mono text-xs"
        inputMode="numeric"
      />
      {port && (
        <Button
          asChild
          size="icon"
          variant="ghost"
          className="size-8 rounded-full"
        >
          <a
            href={preview.url(port)}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={t('previewOpenTab')}
            title={t('previewOpenTab')}
          >
            <ExternalLink className="size-3.5" />
          </a>
        </Button>
      )}
      {!embedded && (
        <Button
          size="icon"
          variant="ghost"
          className="size-8 rounded-full"
          aria-label={t('previewClose')}
          title={t('previewClose')}
          onClick={preview.onClose}
        >
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  );
  return (
    <section
      aria-label={t('console')}
      className={cn(
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : cn(
              'flex shrink-0 flex-col border-t bg-muted/20',
              open ? 'h-[36%] min-h-44' : 'h-10'
            )
      )}
    >
      {!embedded && (
        <div className="flex h-10 shrink-0 items-center gap-2 px-2">
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="flex items-center gap-1 rounded-full px-2 py-1 font-semibold text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform motion-reduce:transition-none',
                !open && '-rotate-90'
              )}
              aria-hidden="true"
            />
            {t('console')}
          </button>
          {statusLine}
          <div className="ml-auto flex min-w-0 items-center gap-1">
            {run && (
              <>
                <CommandField run={run} className="w-56 @xl:w-80" />
                <Button
                  size="icon"
                  variant={inputOpen ? 'secondary' : 'ghost'}
                  className="size-8 rounded-full"
                  aria-label={t('stdin')}
                  aria-pressed={inputOpen}
                  title={t('stdin')}
                  onClick={() => setInputOpen((value) => !value)}
                >
                  <TerminalSquare className="size-3.5" />
                </Button>
              </>
            )}
            {previewControls}
          </div>
        </div>
      )}
      {open && (
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col gap-2',
            embedded ? 'p-2' : 'px-2 pb-2'
          )}
        >
          {embedded && (run || view.exitCode !== null) && (
            <div className="flex min-h-6 shrink-0 items-center gap-2">
              {run && (
                <button
                  type="button"
                  aria-expanded={inputOpen}
                  aria-controls={inputId}
                  onClick={() => setInputOpen((value) => !value)}
                  className="flex min-w-0 items-center gap-1 rounded-full px-1 py-0.5 text-muted-foreground text-xs hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 shrink-0 transition-transform motion-reduce:transition-none',
                      inputOpen && 'rotate-90'
                    )}
                  />
                  <span className="shrink-0 font-semibold">
                    {t('commandAndInput')}
                  </span>
                  {!inputOpen && (
                    <span aria-hidden="true" className="truncate font-mono">
                      {run.command}
                    </span>
                  )}
                </button>
              )}
              {view.exitCode !== null && (
                <div className="ml-auto shrink-0">
                  <WorkbenchRunSummary
                    exitCode={view.exitCode}
                    durationMs={durationMs}
                  />
                </div>
              )}
            </div>
          )}
          {embedded && previewControls && (
            <div className="flex justify-end">{previewControls}</div>
          )}
          {run && inputOpen && (
            <div id={inputId} className="flex shrink-0 flex-col gap-2">
              {embedded && <CommandField run={run} />}
              <Textarea
                aria-label={t('stdin')}
                placeholder={t('stdinPlaceholder')}
                maxLength={PLAYGROUND_STDIN_MAX_LENGTH}
                value={run.stdin}
                onChange={(event) => run.onStdin(event.target.value)}
                className="h-16 min-h-16 rounded-[var(--radius-lg)] font-mono text-xs"
              />
            </div>
          )}
          {view.slowStart !== undefined && (
            // One live region that exists empty and then receives the text, so the
            // note is announced once as it appears.
            <output className="block text-muted-foreground text-xs empty:-mt-2">
              {view.slowStart ? t('sandboxSlowStart') : ''}
            </output>
          )}
          {preview && port ? (
            <iframe
              title={t('preview')}
              sandbox="allow-scripts allow-forms"
              referrerPolicy="no-referrer"
              src={preview.url(port)}
              className={cn(
                'w-full flex-1 rounded-[var(--radius-lg)] border bg-background',
                embedded ? 'min-h-28' : 'min-h-0'
              )}
            />
          ) : runnerUnavailable && !view.text && !running ? null : (
            <pre
              className={cn(
                'min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-lg)] font-mono text-xs leading-relaxed',
                embedded
                  ? 'bg-muted/40 px-2.5 py-2'
                  : 'border bg-card px-3 py-2.5'
              )}
            >
              {preview && !port
                ? t('webPreviewPortHint')
                : view.text || (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      {view.phase && (
                        <Loader2
                          aria-hidden="true"
                          className="size-3.5 animate-spin motion-reduce:animate-none"
                        />
                      )}
                      {running ? runningLabel : t('outputEmpty')}
                    </span>
                  )}
            </pre>
          )}
          {failure && (
            <WorkbenchFailureNotice
              failure={failure}
              onRetry={onRetry}
              retrying={retrying}
            />
          )}
          {!embedded && view.exitCode !== null && (
            <WorkbenchRunSummary
              exitCode={view.exitCode}
              durationMs={durationMs}
            />
          )}
        </div>
      )}
    </section>
  );
}
