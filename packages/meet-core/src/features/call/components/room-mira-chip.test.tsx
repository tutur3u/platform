// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { RoomMiraChip } from './room-mira-chip';

afterEach(cleanup);

it('uses the unified 44px round top-bar button with the status dot inside', () => {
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
  const dot = chip.querySelector('[data-state="off"]');
  expect(dot).toBeTruthy();
});

it('shows its label from sm up and stays icon-only on phones', () => {
  render(
    <RoomMiraChip state="on" title="Mira" label="Mira">
      <p>details</p>
    </RoomMiraChip>
  );
  const chip = screen.getByRole('button', { name: 'Mira' });
  expect(chip.className).toContain('h-11');
  expect(chip.className).toContain('max-sm:px-0');
  const label = chip.querySelector('.max-sm\\:sr-only');
  expect(label?.textContent).toBe('Mira');
  expect(chip.querySelector('[data-state="on"]')).toBeTruthy();
});
