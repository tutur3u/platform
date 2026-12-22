// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { InvoicesUnavailableState } from './invoices-unavailable-state';

afterEach(cleanup);

it('announces the failed check and only offers to read the page again', () => {
  render(<InvoicesUnavailableState />);

  expect(screen.getByRole('alert').textContent).toContain('unavailable_title');
  const buttons = screen.getAllByRole('button');
  expect(buttons.map((button) => button.textContent)).toEqual(['retry']);

  fireEvent.click(buttons[0]!);
  expect(refresh).toHaveBeenCalledOnce();
});
