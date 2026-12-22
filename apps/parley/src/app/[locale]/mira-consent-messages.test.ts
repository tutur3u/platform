// @vitest-environment node
import { expect, it } from 'vitest';
import meet_en from '../../../../meet/messages/en.json';
import meet_vi from '../../../../meet/messages/vi.json';
import en from '../../../messages/en.json';
import vi_ from '../../../messages/vi.json';

// Parley mounts the Meet room and its Mira popover, so every Mira consent
// string must ship in Parley with the exact text Meet shows.
it.each([
  {
    locale: 'en',
    parley: en.meet.mira_consent,
    meet: meet_en.meet.mira_consent,
  },
  {
    locale: 'vi',
    parley: vi_.meet.mira_consent,
    meet: meet_vi.meet.mira_consent,
  },
])(
  'ships every Mira consent string in the $locale bundle the same as Meet',
  ({ parley, meet }) => {
    expect(Object.keys(meet).length).toBeGreaterThan(0);
    expect(Object.keys(parley).sort()).toEqual(Object.keys(meet).sort());
    for (const [key, value] of Object.entries(meet)) {
      expect(parley[key as keyof typeof parley], key).toBe(value);
    }
  }
);

// Workspace admins and Tuturuuu staff see this line too, not only the owner.
it('never tells the reader that they are the workspace owner', () => {
  const lines = [en, vi_, meet_en, meet_vi].map(
    (bundle) => bundle.meet.mira_adults.responsibility
  );
  expect(lines).toEqual([
    "The workspace owner is responsible for members' access to and use of these features.",
    'Chủ sở hữu không gian làm việc chịu trách nhiệm về quyền truy cập và việc sử dụng các tính năng này của các thành viên.',
    lines[0],
    lines[1],
  ]);
});
