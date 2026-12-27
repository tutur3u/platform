import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import en from '../../../../../../../messages/en.json';
import vi from '../../../../../../../messages/vi.json';
import { courseGenerationErrorKey } from './course-generation-error';

describe('courseGenerationErrorKey', () => {
  it.each([
    [500, 'COURSE_NOT_CREATED', 'errors.notCreated'],
    [500, 'COURSE_FILE_NOT_READ', 'errors.fileNotRead'],
    [403, 'COURSE_CREDITS_INSUFFICIENT', 'errors.notEnoughCredits'],
    [422, 'COURSE_TOO_LONG', 'errors.tooLong'],
    [429, 'COURSE_TOO_MANY_TRIES', 'errors.tooManyTries'],
    [429, 'RATE_LIMIT_EXCEEDED', 'errors.tooManyTries'],
    [403, 'ai_consent_required', 'errors.consentNeeded'],
    [403, undefined, 'errors.notAllowed'],
    [400, undefined, 'errors.notCreated'],
    [504, undefined, 'errors.unknownOutcome'],
  ] as const)('maps status %s and code %s to %s', (status, code, key) => {
    const error = new InternalApiError('server text', status, code);
    expect(courseGenerationErrorKey(error)).toBe(key);
  });

  it('does not name permission for a refusal in front of the route', () => {
    const error = new InternalApiError('server text', 403);
    error.guardReason = 'blocked';
    expect(courseGenerationErrorKey(error)).toBe('errors.notCreated');
  });

  it('does not promise anything when the connection drops', () => {
    expect(courseGenerationErrorKey(new TypeError('Failed to fetch'))).toBe(
      'errors.unknownOutcome'
    );
  });

  it.each([
    ['en', en],
    ['vi', vi],
  ])('has every sentence in %s', (_, messages) => {
    const { errors } = messages.teachModules.aiGenerate;
    for (const key of [
      'consentNeeded',
      'fileNotRead',
      'notAllowed',
      'notCreated',
      'notEnoughCredits',
      'tooLong',
      'tooManyTries',
      'unknownOutcome',
    ] as const) {
      expect(errors[key]).toMatch(/\.$/u);
    }
  });
});
