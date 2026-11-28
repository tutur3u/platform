/** EduFest 2026 session clock and the public agenda's staff-only boundary. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import en from '../../../messages/edufest-2026.en.json' with { type: 'json' };
import vi from '../../../messages/edufest-2026.vi.json' with { type: 'json' };
import {
  countdown,
  sessionClock,
  sessionStart,
  timelineSegments,
} from './edufest-2026-clock.ts';
import { SESSION_MINUTES } from './edufest-2026-run.ts';

const T0 = Date.parse('2026-12-05T10:00:00+07:00');
const at = (minute: number) => T0 + minute * 60_000;

describe('EduFest session clock', () => {
  it('anchors T0 at 10:00 ICT on the workshop day', () => {
    assert.equal(sessionStart(), T0);
    assert.deepEqual(sessionClock(T0, null), { phase: 'unscheduled' });
  });

  it('counts down to doors (09:40) before the day', () => {
    const clock = sessionClock(at(-21));
    assert.equal(clock.phase, 'before');
    if (clock.phase === 'before') assert.equal(clock.msToDoors, 60_000);
    assert.equal(
      countdown(3 * 86_400_000 + 4 * 3_600_000 + 5 * 60_000),
      '3d 04:05'
    );
    assert.equal(countdown(65_000), '00:01:05');
    assert.equal(countdown(-5), '00:00:00');
  });

  it('names the running step and the whole minutes left in it', () => {
    const doors = sessionClock(at(-20));
    assert.equal(doors.phase === 'live' && doors.step.id, 's0');
    const s5 = sessionClock(at(24.5));
    assert.equal(s5.phase, 'live');
    if (s5.phase === 'live') {
      assert.equal(s5.step.id, 's5');
      assert.equal(s5.stepMinutesLeft, 10);
      assert.ok(Math.abs(s5.progress - 24.5 / SESSION_MINUTES) < 1e-9);
    }
    const lastSecond = sessionClock(at(44.99));
    assert.equal(lastSecond.phase === 'live' && lastSecond.stepMinutesLeft, 1);
  });

  it('holds the 10:45–11:00 buffer, then ends at the hard stop', () => {
    const buffer = sessionClock(at(50));
    assert.deepEqual(buffer, { phase: 'buffer', minutesToHardStop: 10 });
    assert.deepEqual(sessionClock(at(60)), { phase: 'ended' });
  });

  it('splits the 45 minutes into the timeline bar, doors excluded', () => {
    const segments = timelineSegments();
    assert.equal(segments[0]?.id, 's1');
    assert.equal(
      segments.reduce((sum, s) => sum + s.minutes, 0),
      SESSION_MINUTES
    );
  });

  it('has EN and VI copy for every clock phase', () => {
    for (const messages of [en, vi])
      for (const key of [
        'label',
        'before',
        'now',
        'left',
        'buffer',
        'ended',
        'unscheduled',
        'progress',
      ] as const)
        assert.ok(messages.agenda.clock[key], key);
  });
});

describe('EduFest public page: staff-only content stays off it', () => {
  const root = new URL('../../', import.meta.url);
  const inDir = (dir: string, keep: (file: string) => boolean) =>
    readdirSync(new URL(dir, root))
      .filter(keep)
      .map((file) => new URL(`${dir}${file}`, root));
  const sources = [
    ...inDir('components/workshop/', () => true),
    ...inDir('content/workshops/', (file) => !file.endsWith('.test.ts')),
    ...inDir('pages/', (file) => file.startsWith('edufest')),
    new URL('build-defines.ts', root),
    new URL('env.d.ts', root),
  ];
  /** Staff-only modules, defines and readiness fields. */
  const STAFF_MARKERS =
    /edufest-2026-readiness|use-edufest-bugs|run-readiness|readiness-data|staff-access|VERDICTS|__ROADMAP_EDUFEST_BUGS__|\b(ownerLane|lastVerifiedAt|nextEta|checkedAt|pending_fix|new_feature|at_risk)\b/;

  it('no public module imports readiness, the bug feed or staff fields', () => {
    assert.ok(sources.length > 10);
    for (const file of sources)
      assert.doesNotMatch(
        readFileSync(file, 'utf8'),
        STAFF_MARKERS,
        file.pathname
      );
  });

  it('the public messages carry no owners, verdicts or what is left', () => {
    for (const messages of [en, vi]) {
      const agenda = messages.agenda as Record<string, unknown>;
      for (const key of ['ready', 'bugs', 'updated'])
        assert.equal(agenda[key], undefined, key);
      const text = JSON.stringify(messages);
      assert.doesNotMatch(text, STAFF_MARKERS);
      assert.doesNotMatch(text, /\b(pending fix|owner lane|re-check due)\b/i);
    }
  });

  it('links to the signed-in preparation hub, never to staff data', () => {
    const program = readFileSync(
      new URL('components/workshop/program.tsx', root),
      'utf8'
    );
    assert.match(
      program,
      /https:\/\/tuturuuu\.com\/workshops\/edufest-2026\/prep/
    );
  });
});
