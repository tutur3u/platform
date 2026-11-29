'use client';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionFooter,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { MediaDiagnostics } from '../lib/media-diagnostics';
import { ConnectionSummary } from './connection/connection-summary';
import { LatencyChart } from './connection/latency-chart';
import { useLatencySamples } from './connection/use-latency-samples';

/**
 * Connection status at a glance, recent latency, then the actions. In settings
 * it is one card; in the call's connection dialog the same parts stack.
 */
export function ConnectionOverview({
  data,
  actions,
  embedded = false,
}: {
  data?: MediaDiagnostics | null;
  actions?: ReactNode;
  embedded?: boolean;
}) {
  const t = useTranslations('meet.call');
  const samples = useLatencySamples(data);
  if (!embedded)
    return (
      <div className="grid min-w-0 gap-5">
        <ConnectionSummary data={data} />
        <LatencyChart samples={samples} />
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    );
  return (
    <SettingsSection title={t('connection_title')}>
      <SettingsSectionBlock>
        <ConnectionSummary data={data} />
      </SettingsSectionBlock>
      <SettingsSectionBlock>
        <LatencyChart samples={samples} />
      </SettingsSectionBlock>
      {actions && (
        <SettingsSectionFooter className="justify-start">
          {actions}
        </SettingsSectionFooter>
      )}
    </SettingsSection>
  );
}
