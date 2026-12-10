import { BOUNDED_RECONNECT } from '@tuturuuu/internal-api/realtime';
import { expect, it } from 'vitest';
import { PRIVATE_TASK_REALTIME_CHANNEL_CONFIG } from '../useBoardRealtime.types';

it('gives board, task-user and cursor channels the bounded retry policy', () => {
  expect(PRIVATE_TASK_REALTIME_CHANNEL_CONFIG).toMatchObject(BOUNDED_RECONNECT);
});
