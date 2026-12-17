// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { RoomMiraChip } from './room-mira-chip';

afterEach(cleanup);

it('uses the 44px round bar button and shows no live dot while Mira is off', () => {
  render(
    <RoomMiraChip state="off" title="Mira is off for this meeting">
      <p>details</p>
    </RoomMiraChip>
  );
  const chip = screen.getByRole('button', {
    name: 'Mira is off for this meeting',
  });
  expect(chip.className).toContain('size-11');
  expect(chip.className).toContain('rounded-full');
  expect(chip.className).not.toContain('bg-primary');
  const dot = chip.querySelector('[data-state="off"]');
  expect(dot?.className).toContain('hidden');
});

it('tints the button and shows the live dot only while Mira is on', () => {
  render(
    <RoomMiraChip state="on" title="Mira" label="Mira">
      <p>details</p>
    </RoomMiraChip>
  );
  const chip = screen.getByRole('button', { name: 'Mira' });
  expect(chip.className).toContain('size-11');
  expect(chip.className).toContain('bg-primary');
  const dot = chip.querySelector('[data-state="on"]');
  expect(dot).toBeTruthy();
  expect(dot?.className).not.toContain('hidden');
  // The caption under the bar names the control; the button draws no label.
  expect(chip.textContent).toBe('');
});
