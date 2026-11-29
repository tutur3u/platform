import { describe, expect, it } from 'vitest';
import { exportBenchmarksAsCSV } from './horseRacingBenchmarks';

describe('exportBenchmarksAsCSV', () => {
  it('writes numeric benchmark columns unchanged', () => {
    expect(
      exportBenchmarksAsCSV([
        {
          horses: 25,
          raceSize: 5,
          races: 7,
          theoreticalMinimum: 6,
          theoreticalMaximum: 11,
          efficiency: 0.857_142,
          averageTimeMs: 0,
        },
      ])
    ).toBe(
      'Horses,RaceSize,Races,TheoreticalMin,TheoreticalMax,Efficiency,TimeMs\n25,5,7,6,11,0.857,N/A'
    );
  });
});
