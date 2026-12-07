import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from './app-error-boundary';

describe('AppErrorBoundary', () => {
  it('renders the shared status page with recovery actions and a safe reference', () => {
    const reset = vi.fn();
    const error = Object.assign(new Error('sensitive provider response'), {
      digest: 'safe-reference',
    });

    const { container } = render(
      <AppErrorBoundary appName="Calendar" error={error} reset={reset} />
    );

    expect(
      container.querySelector('[data-status-page="error"]')
    ).not.toBeNull();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Something went wrong' })
    ).toBeInTheDocument();
    expect(screen.getByText('safe-reference')).toBeInTheDocument();
    expect(
      screen.queryByText('sensitive provider response')
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledOnce();
  });
});
