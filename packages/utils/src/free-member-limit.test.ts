import { describe, expect, it } from 'vitest';
import { isWorkspaceFullError } from './free-member-limit';

describe('isWorkspaceFullError', () => {
  it.each([
    [Object.assign(new Error(), { code: 'FREE_MEMBER_LIMIT_REACHED' }), true],
    [
      Object.assign(new Error(), { errorCode: 'FREE_MEMBER_LIMIT_REACHED' }),
      true,
    ],
    [Object.assign(new Error(), { code: 'SEAT_LIMIT_REACHED' }), false],
    [new Error('FREE_MEMBER_LIMIT_REACHED'), false],
    [null, false],
  ])('reads the code of %o', (error, expected) => {
    expect(isWorkspaceFullError(error)).toBe(expected);
  });
});
