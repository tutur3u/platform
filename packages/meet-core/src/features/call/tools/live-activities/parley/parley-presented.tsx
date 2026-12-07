'use client';

import { ShieldCheck, Sparkles, X } from '@tuturuuu/icons';
import type { LiveParleyScenario } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ToolIconAction } from '../../tool-ui';
import { type LiveParleyPhase, ParleyPhase } from './parley-phase';

/**
 * The scenario on show in the room: its public card, phase and notices.
 * `trust` is the label shown to people who cannot check the session's card:
 * the room's `source` names it, but never proves it.
 */
export function ParleyPresented({
  scenario,
  phase,
  trust,
  aiNotice,
  notice,
  onEnd,
  onPhase,
}: {
  scenario: LiveParleyScenario;
  phase: LiveParleyPhase;
  trust: 'session' | 'host' | null;
  /** Mira plays this scenario's AI roles in this room. */
  aiNotice: boolean;
  /** A host's note about the card on show, with its action. */
  notice?: ReactNode;
  onEnd?: () => void;
  onPhase?: (phase: LiveParleyPhase) => void;
}) {
  const t = useTranslations('meet.call.live_activities.parley');
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="wrap-break-word text-balance font-semibold text-base">
            {scenario.title}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {scenario.category && (
              <Badge variant="secondary">{scenario.category}</Badge>
            )}
            {trust === 'session' && (
              <Badge variant="outline">
                <ShieldCheck aria-hidden className="size-3.5" />
                {t('session_scenario')}
              </Badge>
            )}
            {trust === 'host' && (
              <Badge variant="outline">{t('host_provided')}</Badge>
            )}
          </div>
        </div>
        {onEnd && <ToolIconAction icon={X} label={t('end')} onClick={onEnd} />}
      </div>
      <ParleyPhase phase={phase} onChange={onPhase} />
      {notice}
      {scenario.briefing && (
        <p className="max-h-56 overflow-y-auto whitespace-pre-wrap text-sm">
          {scenario.briefing}
        </p>
      )}
      <div className="space-y-1 text-muted-foreground text-xs">
        <p>{t('consent')}</p>
        {aiNotice && (
          <p className="flex items-start gap-1.5">
            <Sparkles aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {t('ai_notice')}
          </p>
        )}
      </div>
    </div>
  );
}
