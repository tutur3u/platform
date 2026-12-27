import { readBoardContent } from '../board-content.ts';
import { readDocument } from '../document.ts';
import { readForm } from '../form-content.ts';
import { readSheetContent } from '../sheet-content.ts';
import { readSlidesContent } from '../slides-content.ts';
import type { App } from './app.ts';
import { readCmsContent } from './cms.ts';
import { checkApps, register } from './kinds.ts';
import { sharedApp } from './shared.ts';

const LONGEST = 1_000_000;

/** Every app with entries of its own, by its number. */
export const APPS: readonly App[] = [
  // A space is a document with others below it.
  sharedApp(4, [
    {
      kind: 'doc',
      table: 'docs',
      list: 'docs',
      read: readDocument,
      longest: LONGEST,
    },
  ]),
  sharedApp(5, [
    {
      kind: 'sheet',
      table: 'sheets',
      list: 'sheets',
      read: readSheetContent,
      longest: 8_000_000,
    },
  ]),
  sharedApp(6, [
    {
      kind: 'slides',
      table: 'presentations',
      list: 'presentations',
      read: readSlidesContent,
      longest: LONGEST,
    },
  ]),
  sharedApp(7, [
    {
      kind: 'board',
      table: 'boards',
      list: 'boards',
      read: readBoardContent,
      longest: 10_000_000,
    },
  ]),
  sharedApp(8, [
    {
      kind: 'form',
      table: 'forms',
      list: 'forms',
      read: readForm,
      longest: LONGEST,
    },
  ]),
  sharedApp(9, [
    {
      kind: 'cms-collection',
      table: 'cms_collections',
      list: 'cmsCollections',
      read: (...given) => readCmsContent('cms-collection', ...given),
      longest: 100_000,
      isFlat: true,
    },
    {
      kind: 'cms-entry',
      table: 'cms_entries',
      list: 'cmsEntries',
      read: (...given) => readCmsContent('cms-entry', ...given),
      longest: LONGEST,
      within: 'cms-collection',
    },
  ]),
];

checkApps(APPS);
for (const app of APPS) register(app);
