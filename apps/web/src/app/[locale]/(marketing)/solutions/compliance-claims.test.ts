import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const solutions = import.meta.dirname;

// Answers in a closed question are not in the rendered page, so read the source.
const sources = readdirSync(solutions, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(solutions, entry.name, 'page.tsx'));

const claims =
  /\bHIPAA\b|\bPCI[ -]?DSS\b|\bFERPA\b|\bGDPR\b|\bSOC ?2\b|\bISO[ /]?(?:IEC )?27001\b|bank-grade|cấp ngân hàng|security audits|industry-leading security|privacy regulations|(?:regulatory|safety) compliance|enterprise-grade|24\/7 (?:technical|customer) support/iu;

describe('compliance claims', () => {
  it.each(sources)('%s makes no certification or compliance claim', (file) => {
    expect(readFileSync(file, 'utf8').match(claims)?.[0]).toBeUndefined();
  });
});
