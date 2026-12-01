import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge } from './badge';
import { Button } from './button';
import { Progress } from './progress';

describe('Sorbet component variants', () => {
  it('sizes a call-to-action button without restyling it', () => {
    render(<Button size="cta">Continue</Button>);
    const button = screen.getByRole('button', { name: 'Continue' });
    expect(button).toHaveAttribute('data-size', 'cta');
    expect(button).toHaveClass('h-12', 'font-bold');
  });

  it('offers a compact muted disclosure button', () => {
    render(
      <Button variant="muted" size="compact">
        Expand
      </Button>
    );
    const button = screen.getByRole('button', { name: 'Expand' });
    expect(button).toHaveAttribute('data-variant', 'muted');
    expect(button).toHaveClass(
      'h-7',
      'gap-1',
      'text-xs',
      'text-muted-foreground'
    );
  });

  it('keeps the default badge size and adds a small one', () => {
    render(
      <>
        <Badge>Default</Badge>
        <Badge size="sm">Small</Badge>
      </>
    );
    expect(screen.getByText('Default')).not.toHaveClass('h-5');
    expect(screen.getByText('Small')).toHaveClass('h-5', 'px-1.5');
  });

  it.each([
    ['success', 'bg-dynamic-green'],
    ['caution', 'bg-dynamic-yellow'],
    ['neutral', 'bg-dynamic-gray'],
  ] as const)('paints the %s progress tone', (tone, token) => {
    const { container } = render(<Progress value={40} indicatorTone={tone} />);
    expect(
      container.querySelector('[data-slot="progress-indicator"]')
    ).toHaveClass(token);
  });
});
