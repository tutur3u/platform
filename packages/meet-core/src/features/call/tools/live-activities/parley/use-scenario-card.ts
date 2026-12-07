'use client';

import { useQuery } from '@tanstack/react-query';
import {
  getMeetScenarioCard,
  type MeetScenarioPublicCard,
} from '@tuturuuu/internal-api/meet-call';
import type { LiveParleyScenario } from '@tuturuuu/realtime/meet';

export const scenarioCardKey = (meetingId: string) =>
  ['meet', 'scenario-card', meetingId] as const;

/**
 * The room's locked scenario card from the server. It is the only proof of
 * which scenario the session runs; the room's `source` is a label. Only
 * hosts and co-hosts may read it, so nobody else's session asks for it.
 */
export function useScenarioCard(meetingId: string, enabled: boolean) {
  return useQuery({
    queryKey: scenarioCardKey(meetingId),
    queryFn: () => getMeetScenarioCard(meetingId),
    enabled,
    // The snapshot is immutable once locked.
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}

/** The public fields the room receives; anything else stays on the server. */
export function presentableScenario(scenario: {
  title: string;
  category: string | null;
  briefing: string;
  roles: readonly { name: string; controller: 'human' | 'ai' | 'observer' }[];
}): LiveParleyScenario {
  return {
    title: scenario.title.trim(),
    category: scenario.category?.trim() || null,
    briefing: scenario.briefing.trim(),
    roles: scenario.roles.map(({ name, controller }) => ({
      name: name.trim(),
      controller,
    })),
  };
}

/** Whether the room shows exactly the locked card's public fields. */
export function showsLockedCard(
  scenario: LiveParleyScenario,
  card: MeetScenarioPublicCard
) {
  const locked = presentableScenario(card);
  return (
    scenario.title === locked.title &&
    (scenario.category ?? null) === locked.category &&
    scenario.briefing.trim() === locked.briefing &&
    scenario.roles.length === locked.roles.length &&
    scenario.roles.every(
      (role, index) =>
        role.name === locked.roles[index]?.name &&
        role.controller === locked.roles[index]?.controller
    )
  );
}
