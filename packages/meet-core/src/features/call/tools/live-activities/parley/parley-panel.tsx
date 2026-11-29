'use client';

import { Drama, LogOut, UserCheck, X } from '@tuturuuu/icons';
import { EMPTY_LIVE_PARLEY } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';
import { useMeetTool } from '../../context';
import { ToolAction, ToolIconAction } from '../../tool-ui';
import { ActivityEmpty, ActivityNotice, useActivity } from '../activity-kit';
import type { MeetToolPanelProps } from '../meet-tool';
import { LiveActivityPanelFrame } from '../panel-frame';
import { ParleyRoles } from './parley-roles';
import { ScenarioPicker } from './scenario-picker';

/**
 * A Parley scenario run in the room. Hosts and co-hosts present a published
 * scenario's public briefing; everyone reads it and takes one human role.
 * Role briefs, AI instructions and rubrics never reach the room.
 */
export function ParleyPanel({ onClose }: MeetToolPanelProps) {
  const activity = useActivity();
  const tool = useMeetTool();
  const t = useTranslations('meet.call.live_activities.parley');
  const { scenario, scenarioId, claims } =
    activity.snapshot.parley ?? EMPTY_LIVE_PARLEY;
  const self = activity.selfUserId;
  const own = claims.find((claim) => claim.participantId === self);
  const claim = (role: string | null) =>
    scenarioId && activity.send({ kind: 'parley.claim', scenarioId, role });
  return (
    <LiveActivityPanelFrame title={t('title')} icon={Drama} onClose={onClose}>
      {scenario === null ? (
        activity.canManage && !tool.requiresAccount ? (
          <ScenarioPicker
            meetingId={activity.meetingId}
            enabled={tool.enabled}
            onPresent={(next) =>
              activity.send({ kind: 'parley.present', scenario: next })
            }
          />
        ) : (
          <ActivityEmpty>{t('empty_participant')}</ActivityEmpty>
        )
      ) : (
        <>
          <div className="space-y-2 rounded-2xl border bg-card p-4">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="wrap-break-word text-balance font-semibold text-base">
                  {scenario.title}
                </p>
                <Badge variant="secondary">{scenario.category}</Badge>
                {!activity.canManage && (
                  <p className="text-muted-foreground text-xs">
                    {t('host_provided')}
                  </p>
                )}
              </div>
              {activity.canManage && (
                <ToolIconAction
                  icon={X}
                  label={t('end')}
                  onClick={() =>
                    activity.send({ kind: 'parley.present', scenario: null })
                  }
                />
              )}
            </div>
            {scenario.briefing && (
              <p className="max-h-56 overflow-y-auto whitespace-pre-wrap text-sm">
                {scenario.briefing}
              </p>
            )}
            <p className="text-muted-foreground text-xs">{t('consent')}</p>
          </div>
          <ParleyRoles
            roles={scenario.roles}
            claims={claims}
            nameOf={activity.nameOf}
            action={(role, holder) => {
              if (role.controller !== 'human' || !self) return null;
              if (holder === self)
                return (
                  <ToolIconAction
                    icon={LogOut}
                    label={t('leave_role', { role: role.name })}
                    onClick={() => claim(null)}
                  />
                );
              if (holder) return null;
              return (
                <ToolAction
                  icon={UserCheck}
                  label={own ? t('switch_role') : t('take_role')}
                  aria-label={t('take_named_role', { role: role.name })}
                  onClick={() => claim(role.name)}
                />
              );
            }}
          />
        </>
      )}
      <ActivityNotice error={activity.error} stale={activity.stale} />
    </LiveActivityPanelFrame>
  );
}
