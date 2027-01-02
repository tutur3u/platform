import { expect, test } from 'bun:test';
import { sideListOf } from '../../src/main/side/check';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { toolsList } from '../src/ui/routes/tools/side-list';

test('both tools stay selectable with localized names and folded labels', () => {
  for (const words of [en, vi]) {
    for (const tool of ['qr', 'random'] as const) {
      const list = sideListOf(
        toolsList(tool, (key) => words[key]),
        'tools'
      );
      expect(list?.selected).toBe(tool);
      expect(list?.groups[0]?.rows.map(({ text }) => text)).toEqual([
        words['tools.qr'],
        words['tools.random'],
      ]);
      expect(list?.groups[0]?.rows.map(({ icon }) => icon)).toEqual([
        'QrCode',
        'Dices',
      ]);
    }
  }
});
