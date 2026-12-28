import type { Locale } from '../l10n';
import type { ScreenEntry } from './screenEntry';
import { buildScreensPart1 } from './sampleScreens1';
import { buildScreensPart2 } from './sampleScreens2';
import { buildScreensA1 } from './sampleScreensA1';
import { buildScreensA2 } from './sampleScreensA2';
import { buildScreensA3 } from './sampleScreensA3';
import { buildScreensB1 } from './sampleScreensB1';
import { buildScreensB2 } from './sampleScreensB2';
import { buildScreensB3 } from './sampleScreensB3';
import { buildScreensC1 } from './sampleScreensC1';
import { buildScreensC2 } from './sampleScreensC2';
import { buildScreensC3 } from './sampleScreensC3';

import { buildSessionPreview } from './session/SessionPreview';

const builders = [
  buildSessionPreview,
  buildScreensPart1,
  buildScreensPart2,
  buildScreensA1,
  buildScreensA2,
  buildScreensA3,
  buildScreensB1,
  buildScreensB2,
  buildScreensB3,
  buildScreensC1,
  buildScreensC2,
  buildScreensC3,
];

/** Every screen of the app with invented data, in alphabetical order. */
export function buildSampleScreens(locale: Locale): readonly ScreenEntry[] {
  return builders
    .flatMap((build) => build(locale))
    .sort((a, b) => a.name.localeCompare(b.name));
}
