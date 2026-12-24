import { describe, expect, it } from 'vitest';
import { pickClientMessages } from './client-messages';

describe('pickClientMessages', () => {
  it('returns the listed groups only', () => {
    const messages = { common: { save: 'Save' }, server: { title: 'Server' } };
    expect(pickClientMessages(messages, ['common', 'unknown'])).toEqual({
      common: { save: 'Save' },
    });
  });
});
