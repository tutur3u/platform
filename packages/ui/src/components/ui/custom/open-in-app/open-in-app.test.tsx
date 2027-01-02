// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://tuturuuu.com/personal/tasks"}
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/personal/tasks' }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { OpenInApp } from '../open-in-app';

vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('(Macintosh)');

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

it('offers nothing to a browser that did not ask', () => {
  render(<OpenInApp />);
  expect(screen.queryByRole('link')).toBeNull();
});

it('offers the page, and "Always" is undone where it was ticked', () => {
  localStorage.setItem('tuturuuu.open-in-app.try', '1');
  render(<OpenInApp />);
  expect(screen.getByRole('link').getAttribute('href')).toBe(
    'tuturuuu-desktop://open/personal/tasks'
  );
  fireEvent.click(screen.getByRole('checkbox'));
  expect(localStorage.getItem('tuturuuu.open-in-app.always')).toBe('1');
  fireEvent.click(screen.getByRole('checkbox'));
  expect(localStorage.getItem('tuturuuu.open-in-app.always')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'close' }));
  expect(screen.queryByRole('link')).toBeNull();
});
