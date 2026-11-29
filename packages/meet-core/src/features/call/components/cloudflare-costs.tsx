'use client';
import { useQuery } from '@tanstack/react-query';
import { Cloud, ExternalLink, Info, Sparkles } from '@tuturuuu/icons';
import { getMeetRoomCosts } from '@tuturuuu/internal-api';
import { Badge } from '@tuturuuu/ui/badge';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionFooter,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { RoomPlanLimits } from './room-plan-limits';
import { type SettingsFigureRow, SettingsFigures } from './settings-figures';

const usd = (amount: number) => `$${amount.toFixed(6)}`;

function BlockHeading({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <h4 className="flex items-center gap-2 font-medium text-sm [&_svg]:size-4 [&_svg]:text-muted-foreground">
      {icon}
      {children}
    </h4>
  );
}

/** Room plan limits, then Cloudflare and Mira spend as partial estimates. */
export function CloudflareCosts({ meetingId }: { meetingId: string }) {
  const t = useTranslations('meet.call');
  const query = useQuery({
    queryKey: ['meet-room-costs', meetingId],
    queryFn: () => getMeetRoomCosts(meetingId),
    refetchInterval: 15000,
    retry: false,
  });
  const data = query.data;
  const usage = data?.cloudflare;
  const miraRows: SettingsFigureRow[] = data
    ? [
        [
          t('mira_requests', { count: data.miraRequests }),
          usd(data.miraCostUsd),
          { mono: true },
        ],
      ]
    : [];
  if (data?.miraUnpriced)
    miraRows.push([
      t('unpriced_requests', { count: data.miraUnpriced }),
      '—',
      { muted: true },
    ]);
  if (data?.live && data.live.sessions > 0)
    miraRows.push([
      t('live_mira_periods', { count: data.live.sessions }),
      usd(data.live.costUsd),
      { mono: true },
    ]);
  return (
    <SettingsSection
      title={t('costs_title')}
      description={t('cloudflare_cost_hint')}
      action={<Badge variant="outline">{t('estimated_partial')}</Badge>}
    >
      <SettingsSectionBlock>
        <RoomPlanLimits budget={data?.budget} />
      </SettingsSectionBlock>
      <SettingsSectionBlock>
        <div className="grid gap-3">
          <BlockHeading icon={<Cloud />}>Cloudflare</BlockHeading>
          {!usage ? (
            <p role="status" className="text-muted-foreground text-sm">
              {t('cost_unavailable')}
            </p>
          ) : (
            <>
              <SettingsFigures
                rows={[
                  [t('sfu_egress'), usd(usage.sfuEgressUsd), { mono: true }],
                  [
                    t('received_data'),
                    `${(usage.receivedBytes / 1_000_000_000).toFixed(4)} GB`,
                  ],
                  [
                    t('durable_requests'),
                    usd(usage.durableRequestsUsd),
                    { mono: true },
                  ],
                  [
                    t('reporting_devices'),
                    `${usage.reportingDevices} / ${usage.devices}`,
                  ],
                  [t('storage_writes'), usage.storageWrites.toLocaleString()],
                  [
                    t('cloudflare_other_costs'),
                    t('unallocated'),
                    { muted: true },
                  ],
                ]}
              />
              <p className="flex gap-2 rounded-lg bg-muted p-3 text-muted-foreground text-xs">
                <Info aria-hidden className="size-4 shrink-0" />
                {t('cloudflare_missing_costs')}
              </p>
              {!!usage.limitedReports && (
                <p role="status" className="text-muted-foreground text-xs">
                  {t('cost_reports_limited', { count: usage.limitedReports })}
                </p>
              )}
            </>
          )}
        </div>
      </SettingsSectionBlock>

      {data && (
        <SettingsSectionBlock>
          <div className="grid gap-3">
            <BlockHeading icon={<Sparkles />}>Mira</BlockHeading>
            <SettingsFigures rows={miraRows} />
            {!!data.live?.incomplete && (
              <p role="status" className="text-muted-foreground text-xs">
                {t('incomplete_live_cost', { count: data.live.incomplete })}
              </p>
            )}
          </div>
        </SettingsSectionBlock>
      )}
      <SettingsSectionFooter className="items-center justify-between">
        <span className="text-muted-foreground text-xs">
          {usage ? t('pricing_date', { date: usage.pricingDate }) : null}
        </span>
        <a
          href="https://developers.cloudflare.com/realtime/sfu/pricing/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground text-xs underline underline-offset-4 hover:text-foreground"
        >
          {t('cloudflare_pricing')}
          <ExternalLink aria-hidden className="size-3" />
        </a>
      </SettingsSectionFooter>
    </SettingsSection>
  );
}
