import { Badge } from '@tuturuuu/ui/badge';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import type { Environment, Partner } from '@/lib/easy';

type Translate = (
  key:
    | 'production'
    | 'test'
    | 'missing'
    | 'error'
    | 'entry'
    | 'push'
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
                {state.families}
              </dd>
            </div>
          </dl>
        </SettingsSectionBlock>
      );
  }
}

export function EasyOverview({
  environments,
  t,
}: {
  environments: { partner: Partner; state: Environment }[];
  t: Translate;
}) {
  return (
    <div className="settings-surface mx-auto max-w-4xl space-y-6">
      <h1 className="font-semibold text-2xl tracking-tight">EASY</h1>
      {environments.map(({ partner, state }) => (
        <SettingsSection
          key={partner}
          title={t(partner === 'easy' ? 'production' : 'test')}
        >
          <Details state={state} t={t} />
        </SettingsSection>
      ))}
    </div>
  );
}
