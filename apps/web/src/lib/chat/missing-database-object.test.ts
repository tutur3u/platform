import { describe, expect, it } from 'vitest';
import { isMissingChatDatabaseObject } from './missing-database-object';

describe('isMissingChatDatabaseObject', () => {
  it('recognizes missing functions and tables', () => {
    for (const code of ['PGRST202', '42883', '42P01'])
      expect(isMissingChatDatabaseObject({ code })).toBe(true);
  });

  it('ignores other errors and non-errors', () => {
    for (const value of [{ code: '42501' }, { code: '57014' }, null, 'x'])
      expect(isMissingChatDatabaseObject(value)).toBe(false);
  });
});
