import {
  MAX_TASK_DESCRIPTION_LENGTH,
  MAX_TASK_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { z } from 'zod';
import { taskFleetFields } from './task-fleet-fields';
import { taskDateInputSchema } from './task-policy-rules';

/** Each of these is written after the task itself, and may undo it. */
const WRITTEN_LATER = [
  'label_ids',
  'project_ids',
  'assignee_ids',
  'total_duration',
  'is_splittable',
  'min_split_duration_minutes',
  'max_split_duration_minutes',
  'calendar_hours',
  'auto_schedule',
] as const;

const createTaskFields = z.object({
  ...taskFleetFields,
  /**
   * Chosen by the caller, so that a retry after a lost answer creates nothing.
   * See create-task-replay.ts.
   */
  id: z.guid().optional(),
  name: z.string().trim().min(1).max(MAX_TASK_NAME_LENGTH),
  description: z
    .string()
    .max(MAX_TASK_DESCRIPTION_LENGTH)
    .nullable()
    .optional(),
  description_yjs_state: z
    .array(z.number().int().min(0).max(255))
    .nullable()
    .optional(),
  listId: z.guid(),
  priority: z.enum(['low', 'normal', 'high', 'critical']).nullable().optional(),
  start_date: taskDateInputSchema.nullable().optional(),
  end_date: taskDateInputSchema.nullable().optional(),
  // Mirrors the tasks_estimation_points_check constraint (smallint 0-8).
  estimation_points: z.number().int().min(0).max(8).nullable().optional(),
  label_ids: z.array(z.guid()).optional(),
  project_ids: z.array(z.guid()).optional(),
  assignee_ids: z.array(z.guid()).optional(),
  total_duration: z.number().nonnegative().nullable().optional(),
  is_splittable: z.boolean().nullable().optional(),
  min_split_duration_minutes: z.number().int().min(0).nullable().optional(),
  max_split_duration_minutes: z.number().int().min(0).nullable().optional(),
  calendar_hours: z.string().nullable().optional(),
  auto_schedule: z.boolean().nullable().optional(),
});

// A task with a caller's ID is one insert and nothing else. Were it removed
// again because its labels or schedule failed, a retry that had already found
// it would have reported a task that no longer exists.
export const CreateTaskSchema = createTaskFields.superRefine(
  (task, context) => {
    if (task.id === undefined) return;
    for (const field of WRITTEN_LATER)
      if (task[field] !== undefined)
        context.addIssue({
          code: 'custom',
          path: [field],
          message: `${field} cannot be combined with id. Set it with an update.`,
        });
  }
);
