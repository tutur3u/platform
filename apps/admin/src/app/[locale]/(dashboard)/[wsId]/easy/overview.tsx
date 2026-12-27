import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { Badge } from '@tuturuuu/ui/badge';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import type { Environment, Partner } from '@/lib/easy';
import type { EasySnapshot } from '@/lib/easy-links';
import { LinkControls } from './link-controls';

type Translate = (
  key:
    | 'reauth'
    | 'sign_in'
    | 'history'
    | 'no_changes'
    | 'bind'
    | 'enable'
    | 'disable'
    | 'production'
    | 'test'
    | 'missing'
    | 'error'
    | 'entry'
    | 'push'
    | 'count_error'
    | 'operator'
    | 'families'
    | 'on'
    | 'off'
) => string;

function Details({ state, t }: { state: Environment; t: Translate }) {
  switch (state.kind) {
    case 'missing':
      return <SettingsSectionMessage>{t('missing')}</SettingsSectionMessage>;
    case 'error':
      return (
        <SettingsSectionMessage tone="error">
          {t('error')}
        </SettingsSectionMessage>
      );
    case 'ready':
      return (
        <SettingsSectionBlock>
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            {(['entry', 'push'] as const).map((field) => (
              <div
                className="flex items-center justify-between gap-2 sm:flex-col sm:items-start"
                key={field}
              >
                <dt className="text-muted-foreground">{t(field)}</dt>
                <dd>
                  <Badge variant={state[field] ? 'default' : 'secondary'}>
                    {t(state[field] ? 'on' : 'off')}
                  </Badge>
                </dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
              <dt className="text-muted-foreground">{t('families')}</dt>
              <dd className="font-semibold text-base tabular-nums">
                {state.families ?? (
                  <span role="alert">{t('count_error')}</span>
                )}
              </dd>
            </div>
          </dl>
        </SettingsSectionBlock>
      );
  }
}

export function EasyOverview({
  environments,
  snapshot,
  t,
}: {
  snapshot: EasySnapshot | 'reauth' | 'error';
  environments: { partner: Partner; state: Environment }[];
  t: Translate;
}) {
  return (
    <div className="settings-surface mx-auto max-w-4xl space-y-6">
      <h1 className="font-semibold text-2xl tracking-tight">EASY</h1>
      {snapshot === 'reauth' && (
        <p className="text-muted-foreground text-sm">
          {t('reauth')}{' '}
          <a
            className="font-medium text-foreground underline"
            href={withAppBase('/login?refresh=1&next=%2Finternal%2Feasy')}
          >
            {t('sign_in')}
          </a>
        </p>
      )}
      {snapshot === 'error' && <p role="alert">{t('error')}</p>}
      {environments.map(({ partner, state }) => {
        const link =
          typeof snapshot === 'string'
            ? undefined
            : snapshot.links.find((row) => row.partner === partner);
        return (
          <SettingsSection
            key={partner}
            title={t(partner === 'easy' ? 'production' : 'test')}
          >
            <Details state={state} t={t} />
            {link && <LinkControls key={link.version} link={link} />}
          </SettingsSection>
        );
      })}
      {typeof snapshot !== 'string' && (
        <SettingsSection title={t('history')}>
          {!snapshot.audit.length && (
            <SettingsSectionMessage>{t('no_changes')}</SettingsSectionMessage>
          )}
          {snapshot.audit.map((event) => (
            <SettingsSectionBlock
              className="space-y-1 break-all text-sm"
              key={event.version}
            >
              <p className="font-medium">
                {t(event.partner === 'easy' ? 'production' : 'test')} ·{' '}
                {t(event.action)}
              </p>
              <p>
                {event.old_ws_id && event.old_ws_id !== event.ws_id
                  ? `${event.old_ws_id} → `
                  : null}
                {event.ws_id}
              </p>
              <p className="text-muted-foreground">
                {t('operator')} · {event.actor} ·{' '}
                <time dateTime={event.occurred_at}>
                  {new Date(event.occurred_at).toISOString()}
                </time>
              </p>
            </SettingsSectionBlock>
          ))}
        </SettingsSection>
      )}
    </div>
  );
}
