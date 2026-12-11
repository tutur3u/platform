/**
 * @vitest-environment jsdom
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaskPriorityMark } from './task-priority-mark';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

describe('TaskPriorityMark', () => {
  it('names the priority level', () => {
    render(<TaskPriorityMark priority="high" />);

    expect(
      screen.getByRole('img', { name: 'tasks.priority_high' })
    ).toBeInTheDocument();
  });

  it.each([null, undefined, 'urgent'])(
    'renders nothing for the priority %s',
    (priority) => {
      const { container } = render(<TaskPriorityMark priority={priority} />);

      expect(container).toBeEmptyDOMElement();
    }
  );
});
