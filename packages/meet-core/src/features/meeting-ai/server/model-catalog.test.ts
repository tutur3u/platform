import { readFileSync } from 'node:fs';
import { MEET_AI_MODEL } from '@tuturuuu/ai/meetings/usage';
import { expect, it } from 'vitest';
import { MEET_LIVE_MODEL } from '../../live-assistant/contracts';

it('covers the fixed Meet provider model IDs in the migrated catalog contract', () => {
  const sql = readFileSync(
    new URL(
      '../../../../../../apps/database/supabase/tests/meet-transcription-model-entitlement.sql',
      import.meta.url
    ),
    'utf8'
  );
  const models = [MEET_AI_MODEL, MEET_LIVE_MODEL]
    .map((model) => `'google/${model}'`)
    .sort()
    .join(', ');
  expect(sql).toContain(`array[${models}],`);
  expect(sql).toContain(`or 'google/${MEET_AI_MODEL}' = any(default_models)`);
});
