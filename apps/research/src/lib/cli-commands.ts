import type { SampleScenario, SampleSize } from './ports/types';

/**
 * Top-level files `ttr research generate --size <n>` writes for each sample
 * size Add data offers; the size labels quote the same counts.
 */
export const SAMPLE_SIZE_FILES: Record<SampleSize, number> = {
  small: 60,
  medium: 300,
  large: 1500,
};

/**
 * The `ttr research` commands Add data shows, in the CLI's own grammar
 * (`packages/research-ingest/src/cli/commands.ts`): `ingest <path>` takes
 * `--project`, and `generate` takes `--scenario` and a numeric `--size`.
 * Every command string lives here and nowhere else.
 */
export const RESEARCH_CLI_COMMANDS = {
  ingest: (projectId: string) =>
    `ttr research ingest <folder> --project ${projectId}`,
  generate: (scenario: SampleScenario, size: SampleSize) =>
    `ttr research generate --scenario ${scenario} --size ${SAMPLE_SIZE_FILES[size]}`,
} as const;
