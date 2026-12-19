import { describe, expect, it } from 'vitest';
import {
  isTutoringContentRestricted,
  tutoringConflictNotice,
} from './tutoring-errors';

// Same shape as `InternalApiError`: an Error carrying the API `code`.
function apiError(code?: string) {
  return Object.assign(new Error('nope'), { code, status: 403 });
}

describe('isTutoringContentRestricted', () => {
  it('recognizes the API restriction code', () => {
    expect(
      isTutoringContentRestricted(apiError('TUTORING_CONTENT_RESTRICTED'))
    ).toBe(true);
  });

  it.each([
    apiError(),
    apiError('OTHER'),
    new Error('plain'),
    'TUTORING_CONTENT_RESTRICTED',
    null,
  ])('ignores other failures: %j', (error) => {
    expect(isTutoringContentRestricted(error)).toBe(false);
  });
});

describe('tutoringConflictNotice', () => {
  const slots = [
    { durationMinutes: 60, sessionDate: '2026-12-20', startTime: '10:30' },
    { durationMinutes: 60, sessionDate: '2026-12-20', startTime: '09:30' },
  ];
  // Same shape as `TutoringSchedulingConflictError` from the internal API.
  function refused(conflicts: unknown, conflictSource?: string) {
    return Object.assign(new Error('Scheduling conflict'), {
      code: 'SCHEDULING_CONFLICT',
      conflictSource,
      conflicts,
      status: 409,
    });
  }

  it('points at the draft session the server refused, with its date and time', () => {
    expect(
      tutoringConflictNotice(
        refused([
          {
            conflictType: 'teacher',
            durationMinutes: 60,
            sessionDate: '2026-12-20',
            startTime: '09:30:00',
            studentUserId: 'student-1',
            teacherUserId: 'teacher-1',
          },
        ]),
        slots
      )
    ).toEqual({
      conflictType: 'teacher',
      date: '20/12/2026',
      duration: 60,
      slot: 2,
      source: 'existing',
      time: '09:30',
    });
  });

  it('says when the clash is between sessions of the same form', () => {
    expect(
      tutoringConflictNotice(
        refused(
          [
            {
              conflictType: 'student',
              durationMinutes: 60,
              sessionDate: '2026-12-20',
              startTime: '10:30',
            },
          ],
          'submitted'
        ),
        slots
      )
    ).toMatchObject({ slot: 1, source: 'submitted' });
  });

  it('still describes a clash it cannot match to a draft session', () => {
    expect(
      tutoringConflictNotice(
        refused([
          {
            conflictType: 'student',
            durationMinutes: 45,
            sessionDate: '2026-12-26',
            startTime: '09:30',
            studentUserId: 'student-1',
          },
        ]),
        slots
      )
    ).toMatchObject({
      conflictType: 'student',
      date: '26/12/2026',
      slot: null,
    });
  });

  it.each([
    refused([]),
    refused([{ conflictType: 'room' }]),
    refused(undefined),
    Object.assign(new Error('nope'), { code: 'OTHER', conflicts: [] }),
    new Error('plain'),
    null,
  ])('ignores anything that is not a described clash: %j', (error) => {
    expect(tutoringConflictNotice(error, slots)).toBeNull();
  });
});
