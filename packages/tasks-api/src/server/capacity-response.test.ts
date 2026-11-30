import { describe, expect, it } from 'vitest';
import { taskCapacityViolationResponse } from './capacity-response';

describe('task capacity violation response', () => {
  it('maps a hard capacity rule violation to 409 with its details', async () => {
    const violation = {
      ruleId: 'rule-1',
      ruleName: 'WIP',
      metric: 'task_count',
      currentValue: 3,
      attemptedValue: 4,
      limit: 3,
    };

    const response = taskCapacityViolationResponse({
      code: 'P0001',
      message: 'TASK_CAPACITY_EXCEEDED',
      details: JSON.stringify(violation),
    });

    expect(response?.status).toBe(409);
    await expect(response?.json()).resolves.toEqual({
      code: 'TASK_CAPACITY_EXCEEDED',
      violations: [violation],
    });
  });

  it('returns null for errors that are not capacity violations', () => {
    expect(
      taskCapacityViolationResponse({ code: '23505', message: 'duplicate' })
    ).toBeNull();
    expect(taskCapacityViolationResponse(null)).toBeNull();
  });
});
