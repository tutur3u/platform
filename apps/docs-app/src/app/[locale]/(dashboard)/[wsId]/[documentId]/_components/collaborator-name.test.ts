import { describe, expect, it } from 'vitest';
import { collaboratorName } from './collaborator-name';

describe('collaboratorName', () => {
  it('prefers the display name, then full name, then handle', () => {
    expect(
      collaboratorName(
        { display_name: 'QA Tester 1', full_name: 'Full', handle: 'qa1' },
        'Collaborator'
      )
    ).toBe('QA Tester 1');
    expect(
      collaboratorName(
        { display_name: '  ', full_name: 'QA Full', handle: 'qa1' },
        'Collaborator'
      )
    ).toBe('QA Full');
    expect(
      collaboratorName(
        { display_name: null, full_name: null, handle: 'qa1' },
        'Collaborator'
      )
    ).toBe('qa1');
  });

  it('falls back to the localized label instead of an account id', () => {
    expect(collaboratorName(undefined, 'Cộng tác viên')).toBe('Cộng tác viên');
    expect(
      collaboratorName(
        { display_name: null, full_name: null, handle: null },
        'Collaborator'
      )
    ).toBe('Collaborator');
  });
});
