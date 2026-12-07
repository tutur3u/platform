import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToastProgress } from './toast-progress';

describe('ToastProgress', () => {
  it('clamps out-of-range counts', () => {
    render(<ToastProgress done={12} label="Restoring tasks" total={10} />);
    expect(screen.getByText('10/10')).toBeInTheDocument();

    render(<ToastProgress done={-3} label="Moving tasks" total={0} />);
    expect(screen.getByText('0/0')).toBeInTheDocument();
    expect(
      screen.getByRole('progressbar', { name: 'Moving tasks' })
    ).toHaveAttribute('aria-valuenow', '0');
  });
});
