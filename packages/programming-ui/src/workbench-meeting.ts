import type { PlaygroundLanguage } from '@tuturuuu/types/primitives/playgrounds';
import type { ReactNode } from 'react';
import type { WorkbenchCheck } from './code-diagnostics';
import type { WorkbenchMira } from './mira-code-presence';
import type { WorkbenchTestRun } from './workbench-meeting-output';

export type RunnerAvailability = 'ready' | 'unavailable' | 'not_configured';
export type RunnerRefusal = {
  /** Identifies the explanation card for aria-describedby. */
  id: string;
  reason: Exclude<RunnerAvailability, 'ready'>;
};

/** A panel the overflow menu opens, such as Run history or Permissions. */
export interface WorkbenchPanel {
  id: string;
  label: string;
  /** Things waiting for an answer; marks the menu button too. */
  count?: number;
  content: ReactNode;
}

/** What a meeting adds to the workbench; Learn passes none of it. */
export interface WorkbenchMeeting {
  mira: WorkbenchMira;
  panels?: readonly WorkbenchPanel[];
  /** Overflow menu items the meeting owns, such as text size. */
  settings?: ReactNode;
  /** A control that belongs before Run, such as asking to edit. */
  lead?: ReactNode;
  /** A lasting room problem, shown beside Run instead of as a banner. */
  notice?: string;
  /** Replaces the read-only note for a moment. */
  hint?: string;
  /** The surface's own frame already shows who is here. */
  presenceShown?: boolean;
  runTests?: (source: string) => Promise<WorkbenchTestRun>;
  onRuntime?: (language: PlaygroundLanguage) => void;
  runtimePending?: boolean;
  /** The runner refused a run while this coding panel was open, so Run starts disabled. */
  runnerAvailability?: RunnerAvailability;
  onRunnerAvailability?: (availability: RunnerAvailability) => void;
  /** Compiler problems for C, C++ and Java; absent where the host has no checker. */
  check?: WorkbenchCheck;
  /** Whether this person may Run; a room grants it apart from edit. */
  canRun?: boolean;
  /** Editor text size in pixels; the editor default when absent. */
  fontSize?: number;
  /** Keep the host's open file and cursor line in view. */
  followOwner?: boolean;
  /** Whether this person's pointer reaches the room; the room enforces it too. */
  shareCursor?: boolean;
  /** This person typed or picked a file while following; following stops. */
  onFollowExit?: () => void;
  /** A view-only participant tried to type into the shared code. */
  onViewOnlyInput?: () => void;
}
