import {
  MEET_LIVE_ASSESSMENT_ENABLED,
  MEET_LIVE_PARLEY_ENABLED,
} from '@tuturuuu/realtime/meet';
import type { ComponentType } from 'react';
import { liveAssessmentTool } from './live-activities/assessment/definition';
import { liveFlashcardsTool } from './live-activities/flashcards/definition';
import { liveGameTool } from './live-activities/game/definition';
import { liveIcebreakerTool } from './live-activities/icebreaker/definition';
import { liveParleyTool } from './live-activities/parley/definition';
import type { MeetToolPanelProps } from './live-activities/meet-tool';
import { liveQaTool } from './live-activities/qa/definition';
import { pollsTool } from './polls';
import { quizTool } from './quiz';
import { timersTool } from './timers';
import { upskiiTool } from './upskii/definition';
import { whiteboardTool } from './whiteboard/definition';
import { workspaceItemTool } from '../workspace-items/definition';

/** What the hub passes every tool panel; `useMeetTool()` has the rest. */
export type { MeetToolPanelProps };

/**
 * One entry in the in-call tools hub.
 *
 * `label` is a full next-intl message key (for example
 * `meet.call.polls.title`); the hub falls back to the raw string when the key
 * is missing. `Panel` renders its own side panel and may read the call through
 * `useMeetTool()` from `./context`.
 */
export type MeetToolDefinition = {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  Panel: ComponentType<MeetToolPanelProps>;
};

/** Owned by the live activities lane under `tools/live-activities`. */
export const liveActivityTools: readonly MeetToolDefinition[] = [
  liveQaTool,
  liveAssessmentTool,
  liveFlashcardsTool,
  liveGameTool,
  liveIcebreakerTool,
];

/**
 * The hub's tools. An activity switched off is not among them, so neither the
 * Activities menu nor a co-host's list offers it. Parley is off unless named.
 */
export function meetToolsFor(features: {
  assessment: boolean;
  parley?: boolean;
}): readonly MeetToolDefinition[] {
  return [
    pollsTool,
    timersTool,
    quizTool,
    ...liveActivityTools,
    ...(features.parley ? [liveParleyTool] : []),
    whiteboardTool,
    upskiiTool,
    workspaceItemTool,
  ].filter((tool) => features.assessment || tool !== liveAssessmentTool);
}

export const meetTools = meetToolsFor({
  assessment: MEET_LIVE_ASSESSMENT_ENABLED,
  parley: MEET_LIVE_PARLEY_ENABLED,
});

export function findMeetTool(
  id: string | null,
  tools: readonly MeetToolDefinition[] = meetTools
) {
  return id ? (tools.find((tool) => tool.id === id) ?? null) : null;
}
