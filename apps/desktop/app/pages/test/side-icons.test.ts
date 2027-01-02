import { expect, test } from 'bun:test';
import { sideListOf } from '../../src/main/side/check';
import { ICONS } from '../../src/page/icons';
import { DATASET_ICONS } from '../src/ui/lib/dataset-icons';

test('an entry of the sidebar has an icon, never text in its place', () => {
  // Text that an app sends for an icon does not get through.
  const list = sideListOf(
    {
      app: 'tools',
      name: 'Tools',
      groups: [{ id: 'tools', rows: [{ id: 'qr', text: 'QR', letters: 'QR' }] }],
    },
    'tools'
  );
  expect(list?.groups[0]?.rows[0]).toEqual({ id: 'qr', text: 'QR' });
  // A collection shows the icon that was chosen for it, whichever it is.
  for (const { name } of DATASET_ICONS) expect(Object.keys(ICONS)).toContain(name);
});
