import {
  MAX_TASK_DESCRIPTION_LENGTH,
  MAX_TASK_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { z } from 'zod';
import { taskFleetFields } from './task-fleet-fields';
import { taskDateInputSchema } from './task-policy-rules';

export const CreateTaskSchema = z.object({
  ...taskFleetFields,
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
