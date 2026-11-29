import { expect, it } from 'vitest';
import { liveAssessmentTiming } from './clock';

it('converts the server clock to the receiver’s monotonic clock, including exact boundaries', () => {
  const run = {
    startAt: 3000,
    deadlineAt: 33000,
    closed: false,
    mode: 'host-paced' as const,
    revealed: false,
    questionIndex: 0,
    questionCount: 3,
    allowGuests: false,
    leaderboard: false,
  };
  for (const receivedAt of [90, 130000]) {
    const clock = { run, serverNow: 2000, receivedAt };
    expect(liveAssessmentTiming(clock, receivedAt + 999)).toEqual({
      phase: 'waiting',
      seconds: 1,
    });
    expect(liveAssessmentTiming(clock, receivedAt + 1000)).toEqual({
      phase: 'open',
      seconds: 30,
    });
    expect(liveAssessmentTiming(clock, receivedAt + 31000)).toEqual({
      phase: 'closed',
      seconds: 0,
    });
    expect(
      liveAssessmentTiming(
        { ...clock, run: { ...run, closed: true } },
        receivedAt
      )
    ).toEqual({
      phase: 'closed',
      seconds: 0,
    });
  }
});
