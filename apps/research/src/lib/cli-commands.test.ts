import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import { RESEARCH_CLI_COMMANDS, SAMPLE_SIZE_FILES } from './cli-commands';
import type { SampleSize } from './ports/types';

const SIZES = Object.keys(SAMPLE_SIZE_FILES) as SampleSize[];

describe('RESEARCH_CLI_COMMANDS', () => {
  it('ingests a folder into the project', () => {
    expect(RESEARCH_CLI_COMMANDS.ingest('lumen')).toBe(
      'ttr research ingest <folder> --project lumen'
    );
  });

  it.each(SIZES)(
    'generates the %s sample with the CLI numeric --size',
    (size) => {
      const command = RESEARCH_CLI_COMMANDS.generate(
        'compliance-finance',
        size
      );
      expect(command).toBe(
        `ttr research generate --scenario compliance-finance --size ${SAMPLE_SIZE_FILES[size]}`
      );
      expect(command).toMatch(/--size [1-9]\d*$/u);
      expect(command).not.toMatch(/--project/u);
    }
  );

  it.each(SIZES)('labels the %s sample with its file count', (size) => {
    const files = SAMPLE_SIZE_FILES[size];
    const sizes = (bundle: typeof en) =>
      bundle.add.sample.sizes as Record<SampleSize, string>;
    expect(sizes(en)[size].replace(/,/gu, '')).toContain(String(files));
    expect(sizes(vi)[size].replace(/\./gu, '')).toContain(String(files));
  });
});
