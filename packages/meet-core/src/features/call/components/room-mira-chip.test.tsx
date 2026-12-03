// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { RoomMiraChip } from './room-mira-chip';

afterEach(cleanup);

it('keeps the phone chip to the mark and dot, named by its full title', () => {
  render(
    <RoomMiraChip state="off" title="Mira is off for this meeting">
      <p>details</p>
    </RoomMiraChip>
  );
  const chip = screen.getByRole('button', {
    name: 'Mira is off for this meeting',
  });
  const word = [...chip.querySelectorAll('span')].find(
    (span) => span.textContent === 'Mira'
  );
  // The header row is narrow on phones; the word returns from `sm` up.
  expect(word?.className).toContain('max-sm:hidden');
});
