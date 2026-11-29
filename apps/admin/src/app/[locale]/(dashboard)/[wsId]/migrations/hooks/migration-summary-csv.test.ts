import { describe, expect, it } from 'vitest';
import { migrationSummaryCsv } from './migration-summary-csv';

const row = {
  module: 'Users',
  status: 'Error',
  externalTotal: 10,
  internalTotal: 8,
  existingTotal: 2,
  newRecords: 6,
  updates: -1,
  duplicates: 0,
  stage: 'Sync - users',
  error: '=HYPERLINK("https://attacker.example")\nretry',
};

describe('migration summary CSV', () => {
  it('escapes external error text and keeps counts numeric', () => {
    const [header, ...data] = migrationSummaryCsv([row]).split('\n');

    expect(header).toBe(
      'Module,Status,External Total,Internal Synced,Existing Records,New Records,Updates,Duplicates,Current Stage,Error'
    );
    expect(data.join('\n')).toBe(
      `Users,Error,10,8,2,6,-1,0,Sync - users,"'=HYPERLINK(""https://attacker.example"")\nretry"`
    );
  });
});
