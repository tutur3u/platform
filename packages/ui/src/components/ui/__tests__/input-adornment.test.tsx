import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Input } from '../input';

describe('Input startAdornment', () => {
  it('renders the bare input when no adornment is given', () => {
    const { container } = render(<Input aria-label="field" />);
    expect(container.querySelector('[data-slot="input-adornment"]')).toBeNull();
    expect(screen.getByLabelText('field').className).not.toContain('ps-9');
  });

  it('draws a decorative icon inside the field and reserves its space', () => {
    const { container } = render(
      <Input aria-label="field" startAdornment={<svg data-testid="icon" />} />
    );
    const wrapper = container.querySelector('[data-slot="input-adornment"]');
    expect(wrapper).not.toBeNull();
    expect(wrapper?.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByLabelText('field').className).toContain('ps-9');
    expect(
      screen.getByLabelText('field').closest('[data-slot="input-adornment"]')
    ).toBe(wrapper);
  });
});
