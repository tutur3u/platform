import { getFormatter, getTranslations } from 'next-intl/server';
import type {
  PinRegistration,
  PinRegistrationEntry,
  ReleasePinBundle,
} from '@/lib/infrastructure/release-pin-bundle';

export async function ReleasePinWorkflows({
  bundle,
}: {
  bundle: ReleasePinBundle;
}) {
  const t = await getTranslations('deployments.release_candidates');
  const format = await getFormatter();
  const { registration } = bundle;
  const plan = new Map<string, PinRegistrationEntry>(
    registration.kind === 'registered'
      ? registration.entries.map((entry) => [entry.file, entry])
      : []
  );
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        {t('workflows.summary', {
          count: bundle.summary.workflows.length,
        })}
      </summary>
      <div className="mt-2 space-y-3">
        <p className="text-muted-foreground text-xs">
          {registrationText(registration, t, format)}
          {registration.kind === 'registered' && registration.logsUrl && (
            <>
              {' '}
              <a
                href={registration.logsUrl}
                target="_blank"
                rel="noreferrer"
                className="underline-offset-2 hover:underline"
              >
                {t('open_run')}
              </a>
            </>
          )}
        </p>
        <ul className="divide-y rounded-md border">
          {bundle.summary.workflows.map((workflow) => {
            const entry = plan.get(workflow.file);
            return (
              <li
                key={workflow.path}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
              >
                <span className="min-w-0 break-all font-mono text-xs">
                  {workflow.file}
                </span>
                <span className="text-xs">
                  {t(`statuses.${workflow.status}`)}
                </span>
                <span className="text-muted-foreground text-xs">
                  {t(`groups.${workflow.group}`)}
                  {' · '}
                  {t(
                    `sources.${
                      workflow.event === 'push'
                        ? 'push'
                        : workflow.event === 'workflow_dispatch'
                          ? 'dispatch'
                          : 'none'
                    }`
                  )}
                </span>
                {workflow.url && workflow.runId !== null ? (
                  <a
                    href={workflow.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-xs underline-offset-2 hover:underline"
                  >
                    {t('run_id', {
                      run: workflow.runId,
                      attempt: workflow.attempt ?? 1,
                    })}
                  </a>
                ) : null}
                {registration.kind === 'registered' && (
                  <span className="break-all font-mono text-muted-foreground text-xs">
                    {entry?.closureKey
                      ? t('closure_key', { key: entry.closureKey })
                      : t(
                          `plan_entry.${
                            entry?.run === true
                              ? 'run'
                              : entry?.run === false
                                ? 'skip'
                                : 'none'
                          }`
                        )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}

function registrationText(
  registration: PinRegistration,
  t: Awaited<ReturnType<typeof getTranslations>>,
  format: Awaited<ReturnType<typeof getFormatter>>
) {
  switch (registration.kind) {
    case 'unconfigured':
      return t('registration.unconfigured');
    case 'unavailable':
      return t('registration.unavailable', { code: registration.code });
    case 'absent':
      return t('registration.absent');
    case 'registered':
      return t('registration.registered', {
        run: registration.runId,
        attempt: registration.runAttempt,
        at: format.dateTime(new Date(registration.registeredAt), {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
      });
    default: {
      const unreachable: never = registration;
      return unreachable;
    }
  }
}
