import type { Unlock } from '@tuturuuu/habits-core';
import { getMessages, type Locale, type MessageKey } from '../../../l10n';

const PARTS: Record<Unlock, MessageKey> = {
  butterflies: 'gardenButterflies',
  tree: 'gardenTree',
  path: 'gardenPath',
  pond: 'gardenPond',
  bird: 'gardenBird',
  bench: 'gardenBench',
  lanterns: 'gardenLanterns',
};

export const gardenPart = (id: Unlock, locale: Locale): string =>
  getMessages(locale)[PARTS[id]];
