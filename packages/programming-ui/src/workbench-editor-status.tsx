'use client';
import {
  CircleAlert,
  CircleCheck,
  Loader2,
  Lock,
  Pause,
} from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { DiagnosticsStatus } from './code-diagnostics';

function ProblemsStatus({ status }: { status: DiagnosticsStatus }) {
  const t = useTranslations('programmingPlayground');
  switch (status.kind) {
    case 'off':
      return null;
    case 'checking':
      return (
        <span className="flex items-center gap-1 whitespace-nowrap">
          <Loader2
            aria-hidden="true"
            className="size-3.5 animate-spin motion-reduce:animate-none"
          />
          {t('diagnosticsChecking')}
        </span>
      );
    case 'paused':
      return (
        <span className="flex items-center gap-1 whitespace-nowrap">
          <Pause aria-hidden="true" className="size-3.5" />
          {t('diagnosticsPaused')}
        </span>
      );
    case 'tooLarge':
      return (
        <span className="flex items-center gap-1 whitespace-nowrap">
          <Pause aria-hidden="true" className="size-3.5" />
          {t('diagnosticsTooLarge')}
        </span>
      );
    case 'ready': {
      const Icon = status.problems ? CircleAlert : CircleCheck;
      return (
        <span className="flex items-center gap-1 whitespace-nowrap">
          <Icon aria-hidden="true" className="size-3.5" />
          <span className={status.problems ? undefined : '@max-lg:sr-only'}>
            {t('diagnosticsProblems', { count: status.problems })}
          </span>
        </span>
      );
    }
  }
}

/**
 * What a screen reader hears: the settled state, once per change. Checking is
 * visual only and keeps the last announcement, so an unchanged count is not
 * read out again after every check. It is announced once the state has held
 * for a second, so a stream of worker updates does not chatter.
 */
const ANNOUNCE_SETTLE_MS = 1000;
function ProblemsAnnouncement({ status }: { status: DiagnosticsStatus }) {
  const t = useTranslations('programmingPlayground');
  const text =
    status.kind === 'checking'
      ? undefined
      : status.kind === 'off'
        ? ''
        : status.kind === 'paused'
          ? t('diagnosticsPaused')
          : status.kind === 'tooLarge'
            ? t('diagnosticsTooLarge')
            : t('diagnosticsProblems', { count: status.problems });
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    if (text === undefined) return;
    const timer = setTimeout(() => setAnnounced(text), ANNOUNCE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <output aria-live="polite" className="sr-only">
      {announced}
    </output>
  );
}

/** The editor's part of the status bar: its problems, and whether this person can type. */
export function WorkbenchEditorStatus({
  editable,
  diagnostics = { kind: 'off' },
  hint,
}: {
  editable: boolean;
  diagnostics?: DiagnosticsStatus;
  /** Replaces the read-only note for a moment, e.g. after a viewer types. */
  hint?: string;
}) {
  const t = useTranslations('programmingPlayground');
  return (
    <>
      <span className="inline-flex shrink-0 items-center">
        <span aria-hidden="true">
          <ProblemsStatus status={diagnostics} />
        </span>
        <ProblemsAnnouncement status={diagnostics} />
      </span>
      {hint ? (
        <span role="status" className="truncate">
          {hint}
        </span>
      ) : (
        !editable && (
          <span
            className="flex shrink-0 items-center gap-1"
            title={t('readOnly')}
          >
            <Lock aria-hidden="true" className="size-3.5" />
            <span className="@max-lg:sr-only">{t('readOnly')}</span>
          </span>
        )
      )}
    </>
  );
}
