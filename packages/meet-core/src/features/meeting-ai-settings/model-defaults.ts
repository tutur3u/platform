import { MEET_GEMINI_LIVE_MODEL } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import type { MeetAiSettings, MeetAiTask } from './ai-settings-contract';

/**
 * Where a meeting's model for one task comes from. The server picks the
 * cheapest eligible model on the paying plan when nobody chose one.
 */
export type MeetModelSource = 'meeting' | 'platform';

export type MeetTaskModel =
  | {
      kind: 'resolved';
      source: MeetModelSource;
      model: { id: string; label: string };
    }
  | { kind: 'not_on_plan' }
  | { kind: 'unavailable' };

/**
 * The model a task runs with right now, matching the server's order: the
 * meeting's choice when the paying plan offers it, otherwise the first
 * eligible model (the cheapest one that fits the task). A choice the plan
 * no longer offers is refused by the server rather than replaced.
 */
export function effectiveMeetTaskModel(
  settings: Pick<MeetAiSettings, 'models' | 'eligibleModels'>,
  task: MeetAiTask
): MeetTaskModel {
  const eligible = settings.eligibleModels[task];
  const chosen = settings.models[task];
  if (chosen) {
    const picked = eligible.find((model) => model.id === chosen);
    return picked
      ? { kind: 'resolved', source: 'meeting', model: picked }
      : { kind: 'not_on_plan' };
  }
  const automatic = eligible[0];
  return automatic
    ? { kind: 'resolved', source: 'platform', model: automatic }
    : { kind: 'unavailable' };
}

const LIVE_MODEL_LABELS: Record<string, string> = {
  'gemini-3.1-flash-live-preview': 'Gemini 3.1 Flash Live',
};

/**
 * The only Live model production admits for Mira voice in Meet. It is a
 * platform setting; workspaces and meetings cannot change it.
 */
export const MEET_LIVE_MODEL_OPTION = {
  id: MEET_GEMINI_LIVE_MODEL,
  label: LIVE_MODEL_LABELS[MEET_GEMINI_LIVE_MODEL] ?? MEET_GEMINI_LIVE_MODEL,
} as const;
