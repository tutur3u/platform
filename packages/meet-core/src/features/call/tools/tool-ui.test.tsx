// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { Share2 } from '@tuturuuu/icons';
import { afterEach, expect, it } from 'vitest';
import { ToolAction } from './tool-ui';

afterEach(cleanup);

it('shrinks to its icon in a narrow pane and keeps its name and a tooltip', () => {
  render(<ToolAction icon={Share2} label="Share" iconInNarrowPane />);
  const button = screen.getByRole('button', { name: 'Share' });
  expect(button.title).toBe('Share');
  expect([...button.classList]).toEqual(
    expect.arrayContaining([
      '@max-md:w-8',
      // Outranks the sm size's `has-[>svg]:px-2.5`; a bare px-0 would not.
      '@max-md:has-[>svg]:px-0',
    ])
  );
  expect([...screen.getByText('Share').classList]).toEqual(['@max-md:sr-only']);
});

it('keeps its label everywhere else', () => {
  render(<ToolAction icon={Share2} label="Share" />);
  const button = screen.getByRole('button', { name: 'Share' });
  expect(button.title).toBe('');
  expect(button.className).not.toContain('@max-md');
});
