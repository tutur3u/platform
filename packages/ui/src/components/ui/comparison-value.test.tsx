import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ComparisonValue } from './comparison-value';

it('keeps numeric quotas visible instead of hiding the limit in an icon', () => {
  render(
    <ComparisonValue value="20 GiB" label="20 GiB" context="Plus: Drive" />
  );
  expect(
    screen.getByRole('button', { name: 'Plus: Drive: 20 GiB' }).textContent
  ).toBe('20 GiB');
});
