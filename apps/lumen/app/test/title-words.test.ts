import { expect, test } from 'bun:test';
import { titleWords } from '../src/ui/lib/title-words';

test('title words are distinctive, lower case and Unicode aware', () => {
  expect(titleWords('The Plan and THE plan, v2 2026')).toEqual(['plan', '2026']);
  expect(titleWords('Kế hoạch tuyển dụng của nhóm')).toEqual(['hoạch', 'tuyển', 'dụng', 'nhóm']);
});
