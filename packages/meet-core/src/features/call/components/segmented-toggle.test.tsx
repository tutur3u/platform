// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SegmentedToggle, SegmentedToggleItem } from './segmented-toggle';

afterEach(cleanup);

it('draws a segmented track with a raised selected thumb', () => {
  const onValueChange = vi.fn();
  const { container } = render(
    <SegmentedToggle value="a" onValueChange={onValueChange} aria-label="View">
      <SegmentedToggleItem value="a">A</SegmentedToggleItem>
      <SegmentedToggleItem value="b">B</SegmentedToggleItem>
    </SegmentedToggle>
  );

  const group = container.querySelector<HTMLElement>(
    '[data-slot="toggle-group"]'
  );
  if (!group) throw new Error('toggle group not rendered');
  expect(group.dataset.variant).toBe('segmented');
  expect(group.className).toContain('bg-muted');

  const selected = screen.getByText('A');
  expect(selected.dataset.variant).toBe('segmented');
  expect(selected.dataset.state).toBe('on');
  expect(selected.className).toContain('data-[state=on]:shadow-xs');
  expect(selected.className).not.toContain('data-[state=on]:text-[var(');

  fireEvent.click(screen.getByText('B'));
  expect(onValueChange).toHaveBeenCalledWith('b');
});
