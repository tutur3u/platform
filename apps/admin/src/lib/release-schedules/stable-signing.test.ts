import { expect, it } from 'vitest';
import {
  buildReleaseSchedules,
  type InventoryRow,
  type Readings,
} from './build';
import inventory from './inventory.json';
import { parseStatus } from './sources';

it('keeps the public 1.1.1 run separate from completion of the signing job', () => {
  const entry = (inventory.rows as InventoryRow[]).find(
    ({ id }) => id === 'desktop-stable-macos'
  )!;
  const time = Date.parse('2027-01-01T06:00:00Z');
  const read = <T>(value: T) => ({ at: time, value, failed: false });
  const runStart = '2027-01-01T04:37:26.000Z';
  const signedAt = '2027-01-01T04:54:58.000Z';
  const workflows = Object.fromEntries(
    [
      [entry.workflow, entry.runs],
      ...(entry.also ?? []).map(({ workflow, runs }) => [workflow, runs]),
    ].map(([file, pattern]) => [
      file,
      {
        state: 'active',
        patterns: [pattern],
        runs:
          file === 'desktop-stable-one-off.yaml'
            ? [
                {
                  id: 53089434726,
                  at: runStart,
                  created: runStart,
                  signedAt,
                  scheduled: false,
                  outcome: 'succeeded',
                  matches: [pattern],
                  steps: ['job:Sign and notarize (release)'],
                  holdUntil: null,
                },
              ]
            : [],
      },
    ])
  );
  const status = parseStatus({
    schema: 1,
    writtenAt: new Date(time).toISOString(),
    webTimer: { enabled: true, leftOut: [] },
    workflows,
  })!;
  const readings: Readings = {
    states: read(status.states),
    runs: new Map([...status.runs].map(([file, value]) => [file, read(value)])),
    webTimer: null,
    follow: null,
    lanes: null,
    npm: new Map(),
    live: new Map([
      [
        'desktop-stable',
        read({
          version: '1.1.1',
          sha: null,
          publishedAt: Date.parse('2027-01-01T04:54:36.988Z'),
        }),
      ],
    ]),
  };
  const [row] = buildReleaseSchedules(
    { rows: [entry], packages: [] },
    readings,
    time
  ).rows;
  expect(row?.lastSigned?.at).toBe(Date.parse(signedAt));
  expect(row?.reasons).not.toContain('signed_not_public');
});
