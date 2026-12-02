// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AvailabilityPlanner from './availability-planner';

const cancelEditing = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/ui/hooks/time-blocking-provider', () => ({
  useTimeBlocking: () => ({ cancelEditing }),
}));
vi.mock('./date-planner', () => ({ default: () => null }));

afterEach(cleanup);

it('drops an unfinished stroke when the paint grid unmounts mid-drag', () => {
  const view = render(
    <AvailabilityPlanner
      plan={{ id: 'p', dates: [] } as never}
      timeblocks={[]}
    />
  );
  expect(cancelEditing).not.toHaveBeenCalled();

  view.unmount();
  expect(cancelEditing).toHaveBeenCalledTimes(1);
});
