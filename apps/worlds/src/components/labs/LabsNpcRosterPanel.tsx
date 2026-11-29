import { Badge } from '@tuturuuu/ui/badge';
import { useId } from 'react';
import {
  formatNumber,
  type LabsCopy,
  type SurfaceLocale,
} from './surface-copy.ts';

export type LabsNpcAgent = {
  id: string;
  name: string;
  role?: string | null;
  walletBalance: number;
  status: 'active' | 'idle' | 'retired';
};

export type LabsEconomySummary = {
  currency: string;
  totalSupply: number;
  circulating: number;
};

const agentStatus = {
  active: 'agentActive',
  idle: 'agentIdle',
  retired: 'agentRetired',
} as const satisfies Record<LabsNpcAgent['status'], keyof LabsCopy>;

export function LabsNpcRosterPanel({
  copy,
  locale,
  agents,
  economy,
}: {
  copy: LabsCopy;
  locale: SurfaceLocale;
  agents: readonly LabsNpcAgent[];
  economy?: LabsEconomySummary | null;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="min-w-0 space-y-4 self-start rounded-lg border border-border bg-card p-4"
    >
      <h2 id={titleId} className="font-semibold text-base tracking-tight">
        {copy.rosterTitle}
      </h2>
      {economy && <h3 className="sr-only">{copy.economyTitle}</h3>}
      {economy && (
        <dl className="grid grid-cols-2 gap-3 break-words rounded-md bg-muted p-3 text-sm">
          <div className="min-w-0">
            <dt className="text-muted-foreground">{copy.totalSupply}</dt>
            <dd className="font-medium tabular-nums">
              {formatNumber(locale, economy.totalSupply)} {economy.currency}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground">{copy.circulating}</dt>
            <dd className="font-medium tabular-nums">
              {formatNumber(locale, economy.circulating)} {economy.currency}
            </dd>
          </div>
        </dl>
      )}
      {agents.length === 0 ? (
        <p className="text-muted-foreground text-sm">{copy.rosterEmpty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {agents.map((agent) => (
            <li
              key={agent.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-sm">{agent.name}</p>
                {agent.role && (
                  <p className="truncate text-muted-foreground text-xs">
                    {agent.role}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm tabular-nums">
                  <span className="sr-only">{copy.walletLabel} </span>
                  {formatNumber(locale, agent.walletBalance)}
                  {economy ? ` ${economy.currency}` : ''}
                </span>
                <Badge
                  variant={agent.status === 'active' ? 'success' : 'secondary'}
                >
                  {copy[agentStatus[agent.status]]}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
