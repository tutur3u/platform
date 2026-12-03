import { describe, expect, it } from 'vitest';
import { participantTimeline } from './participant-timeline';

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 3, 10, minute)).toISOString();

describe('participantTimeline', () => {
  it('is empty without attendance', () => {
    expect(participantTimeline([], new Date())).toEqual({
      points: [],
      peak: 0,
      people: 0,
      bucketMinutes: 1,
    });
  });

  it('counts each person once per bucket across rejoins', () => {
    const result = participantTimeline(
      [
        { kind: 'member', person: 'a', joinedAt: at(0), leftAt: at(2) },
        { kind: 'member', person: 'a', joinedAt: at(2), leftAt: at(4) },
        { kind: 'guest', person: 'g', joinedAt: at(1), leftAt: at(3) },
      ],
      new Date(at(10))
    );
    expect(result.people).toBe(2);
    expect(result.peak).toBe(2);
    expect(result.bucketMinutes).toBe(1);
    expect(
      result.points.map(({ members, guests }) => [members, guests])
    ).toEqual([
      [1, 0],
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
  });

  it('keeps people still in the room until now and caps the bar count', () => {
    const result = participantTimeline(
      [{ kind: 'member', person: 'a', joinedAt: at(0), leftAt: null }],
      new Date(Date.parse(at(0)) + 6 * 60 * 60_000)
    );
    expect(result.points.length).toBeLessThanOrEqual(48);
    expect(result.bucketMinutes).toBe(8);
    expect(result.points.every((point) => point.members === 1)).toBe(true);
  });
});
