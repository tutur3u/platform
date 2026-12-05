import type { SampleScenario, SampleSize } from './ports/types';

/**
 * The `ttr research` commands Add data shows. They must match the CLI's real
 * flags before cutover, so every command string lives here and nowhere else.
 */
export const RESEARCH_CLI_COMMANDS = {
  ingest: (projectId: string) =>
    `ttr research ingest <folder> --project ${projectId}`,
  generate: (projectId: string, scenario: SampleScenario, size: SampleSize) =>
    `ttr research generate --project ${projectId} --scenario ${scenario} --size ${size}`,
} as const;
