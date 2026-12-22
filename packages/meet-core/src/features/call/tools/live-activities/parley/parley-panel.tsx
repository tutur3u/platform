'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  lockMeetScenarioSnapshot,
  type MeetScenarioPublicCard,
} from '@tuturuuu/internal-api/meet-call';
import { Drama, LogOut, Presentation, UserCheck } from '@tuturuuu/icons';
import {
  EMPTY_LIVE_PARLEY,
  type LiveParleyScenario,
} from '@tuturuuu/realtime/meet';
import { useTranslations } from 'next-intl';
import { useScenarioRoom } from '../../../scenario-room/scenario-room-context';
import { useMeetTool } from '../../context';
import { ToolAction, ToolIconAction } from '../../tool-ui';
import { ActivityEmpty, ActivityNotice, useActivity } from '../activity-kit';
import type { MeetToolPanelProps } from '../meet-tool';
import { LiveActivityPanelFrame } from '../panel-frame';
import { ParleyNotesPanel } from './parley-notes-panel';
import { ParleyPresented } from './parley-presented';
import { ParleyRoles } from './parley-roles';
import { ParleySessionBriefing } from './parley-session-briefing';
import { ScenarioPicker } from './scenario-picker';
import {
  presentableScenario,
  scenarioCardKey,
  showsLockedCard,
  useScenarioCard,
} from './use-scenario-card';

/**
 * Scenario practice in the room. Hosts and co-hosts present a scenario's
 * public briefing and move it through its phases; everyone reads it and takes
 * one human role. Role briefs, AI instructions and rubrics never reach the
 * room. In a scenario room the session's locked card comes from the server.
 */
export function ParleyPanel({ onClose }: MeetToolPanelProps) {
  const activity = useActivity();
  const tool = useMeetTool();
  const room = useScenarioRoom();
  const client = useQueryClient();
  const t = useTranslations('meet.call.live_activities.parley');
  const parley = activity.snapshot.parley ?? EMPTY_LIVE_PARLEY;
  const { scenario, scenarioId, claims } = parley;
  const manager = activity.canManage && !tool.requiresAccount;
  // Only hosts and co-hosts may read the locked card; nobody else asks.
  const card = useScenarioCard(
    activity.meetingId,
    manager && room.scenarioActive && tool.enabled
  );
  const self = activity.selfUserId;
  const own = claims.find((claim) => activity.isSelf(claim.participantId));
  const claim = (role: string | null) =>
    scenarioId && activity.send({ kind: 'parley.claim', scenarioId, role });
  const present = (next: LiveParleyScenario) =>
    activity.send({ kind: 'parley.present', scenario: next });
  const showCard = (locked: MeetScenarioPublicCard) =>
    activity.send({
      kind: 'parley.present',
      scenario: presentableScenario(locked),
      source: 'session',
      revision: locked.revision,
    });
  const lock = useMutation({
    mutationFn: (id: string) =>
      lockMeetScenarioSnapshot(activity.meetingId, id),
    onSuccess: ({ card: locked }) => {
      client.setQueryData(scenarioCardKey(activity.meetingId), locked);
      room.markActivityLocked();
      showCard(locked);
    },
    onError: (error) => {
      // Another session locked this meeting first: show that card instead.
      if (error instanceof InternalApiError && error.status === 409)
        room.markActivityLocked();
    },
  });
  const lockError = !lock.isError
    ? null
    : lock.error instanceof InternalApiError && lock.error.status === 409
      ? t('lock_conflict')
      : t('lock_failed');
  // Hosts check the room's card against the server's; `source` proves nothing.
  const differs =
    manager && scenario !== null && card.data
      ? !showsLockedCard(scenario, card.data)
      : false;
  return (
    <LiveActivityPanelFrame title={t('title')} icon={Drama} onClose={onClose}>
      {scenario === null ? (
        manager && room.scenarioActive ? (
          <ParleySessionBriefing card={card} onShow={showCard} />
        ) : manager ? (
          <ScenarioPicker
            meetingId={activity.meetingId}
            enabled={tool.enabled}
            onPresent={present}
            lock={
              room.isHost
                ? {
                    pending: lock.isPending,
                    error: lockError,
                    onLock: (id) => lock.mutate(id),
                  }
                : undefined
            }
          />
        ) : (
          <ActivityEmpty>{t('empty_participant')}</ActivityEmpty>
        )
      ) : (
        <>
          <ParleyPresented
            scenario={scenario}
            phase={parley.phase ?? 'briefing'}
            trust={
              manager ? null : parley.source === 'session' ? 'session' : 'host'
            }
            aiNotice={room.scenarioActive}
            notice={
              differs && card.data ? (
                <div className="space-y-2">
                  <p role="status" className="text-muted-foreground text-sm">
                    {t('not_session_card')}
                  </p>
                  <ToolAction
                    icon={Presentation}
                    label={t('show_briefing')}
                    onClick={() => card.data && showCard(card.data)}
                  />
                </div>
              ) : undefined
            }
            onEnd={
              manager
                ? () =>
                    activity.send({
                      kind: 'parley.present',
                      scenario: null,
                      ...(scenarioId ? { scenarioId } : {}),
                    })
                : undefined
            }
            onPhase={
              manager && scenarioId
                ? (phase) =>
                    activity.send({ kind: 'parley.phase', scenarioId, phase })
                : undefined
            }
          />
          <ParleyRoles
            roles={scenario.roles}
            claims={claims}
            nameOf={activity.nameOf}
            action={(role, holder) => {
              if (role.controller !== 'human' || !self) return null;
              if (holder && activity.isSelf(holder))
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
      {room.isHost && room.scenarioActive && room.canReadNotes && manager && (
        <ParleyNotesPanel
          meetingId={activity.meetingId}
          enabled={tool.enabled}
        />
      )}
    </LiveActivityPanelFrame>
  );
}
