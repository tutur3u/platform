import type { PlaygroundLanguage } from '@tuturuuu/types/primitives/playgrounds';
import type { WorkbenchCheck } from './code-diagnostics';
import type { WorkbenchMira } from './mira-code-presence';
import type { WorkbenchTestRun } from './workbench-meeting-output';

export type RunnerAvailability = 'ready' | 'unavailable' | 'not_configured';
export type RunnerRefusal = {
  /** Identifies the explanation card for aria-describedby. */
  id: string;
  reason: Exclude<RunnerAvailability, 'ready'>;
};

/** What a meeting adds to the workbench; Learn passes none of it. */
export interface WorkbenchMeeting {
  mira: WorkbenchMira;
  collapsibleOutput?: boolean;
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
