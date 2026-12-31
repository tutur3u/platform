import { expect, test } from 'bun:test';
import { CHANNEL } from '../../src/shared/news/entries';
import { valModelsQuery } from '../src/ui/routes/chat/val-models';

test('only Tuturuuu (Dev) asks for the models of Val', () => {
  expect(valModelsQuery.enabled).toBe(CHANNEL === 'dev');
});
