/**
 * Task Scheduler
 *
 * Reads the hour settings of a workspace and reschedules its tasks and habits
 * through the unified scheduler.
 */

import type { SupabaseClient } from '@tuturuuu/supabase';
import { scheduleWorkspace } from './unified-scheduler';

type TimeBlock = {
  startTime: string;
  endTime: string;
};

type DayTimeRange = {
  enabled: boolean;
  timeBlocks: TimeBlock[];
};

type WeekTimeRanges = {
  monday: DayTimeRange;
  tuesday: DayTimeRange;
  wednesday: DayTimeRange;
  thursday: DayTimeRange;
  friday: DayTimeRange;
  saturday: DayTimeRange;
  sunday: DayTimeRange;
};

type HoursSettingsData = {
  personalHours: WeekTimeRanges;
  workHours: WeekTimeRanges;
  meetingHours: WeekTimeRanges;
};

// Default hours: 7am-11pm every day
const DEFAULT_WEEK_RANGES: WeekTimeRanges = {
  monday: {
    enabled: true,
    timeBlocks: [{ startTime: '07:00', endTime: '23:00' }],
  },
  tuesday: {
    enabled: true,
    timeBlocks: [{ startTime: '07:00', endTime: '23:00' }],
  },
  wednesday: {
    enabled: true,
    timeBlocks: [{ startTime: '07:00', endTime: '23:00' }],
  },
  thursday: {
    enabled: true,
    timeBlocks: [{ startTime: '07:00', endTime: '23:00' }],
  },
  friday: {
    enabled: true,
    timeBlocks: [{ startTime: '07:00', endTime: '23:00' }],
  },
  saturday: {
    enabled: true,
    timeBlocks: [{ startTime: '07:00', endTime: '23:00' }],
  },
  sunday: {
    enabled: true,
    timeBlocks: [{ startTime: '07:00', endTime: '23:00' }],
  },
};

/**
 * Fetch hour settings for a workspace
 * Returns default settings (7am-11pm every day) if no workspace settings exist
 */
export async function fetchHourSettings(
  supabase: SupabaseClient,
  wsId: string
): Promise<HoursSettingsData> {
  const { data, error } = await supabase
    .from('workspace_calendar_hour_settings')
    .select('*')
    .eq('ws_id', wsId);

  // If error or no data, return default settings
  if (error) {
    console.error('Error fetching hour settings:', error);
  }

  // Return defaults if no workspace settings exist
  if (!data || data.length === 0) {
    return {
      personalHours: DEFAULT_WEEK_RANGES,
      workHours: DEFAULT_WEEK_RANGES,
      meetingHours: DEFAULT_WEEK_RANGES,
    };
  }

  const parseData = (raw: unknown): WeekTimeRanges | null => {
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }
    return raw as WeekTimeRanges;
  };

  const personalData = parseData(
    data.find((h: any) => h.type === 'PERSONAL')?.data
  );
  const workData = parseData(data.find((h: any) => h.type === 'WORK')?.data);
  const meetingData = parseData(
    data.find((h: any) => h.type === 'MEETING')?.data
  );

  return {
    personalHours: personalData || DEFAULT_WEEK_RANGES,
    workHours: workData || DEFAULT_WEEK_RANGES,
    meetingHours: meetingData || DEFAULT_WEEK_RANGES,
  };
}

/**
 * Reschedule all tasks with auto_schedule enabled in a workspace
 *
 * This function now uses the unified scheduler which:
 * 1. Schedules habits FIRST (by priority)
 * 2. Schedules tasks SECOND (by deadline + priority)
 * 3. Allows urgent tasks to bump lower-priority habit events
 * 4. Reschedules bumped habits to next available slots
 *
 * This ensures coordinated scheduling between habits and tasks.
 */
export async function rescheduleAllAutoScheduleTasks(
  supabase: SupabaseClient,
  wsId: string,
  options: {
    useUnifiedScheduler?: boolean;
    windowDays?: number;
  } = {}
): Promise<{
  rescheduledCount: number;
  errors: string[];
  warnings: string[];
}> {
  const { useUnifiedScheduler = true, windowDays = 30 } = options;

  // Use unified scheduler by default for coordinated habit/task scheduling
  if (useUnifiedScheduler) {
    try {
      const result = await scheduleWorkspace(supabase, wsId, {
        windowDays,
        forceReschedule: true,
      });

      const rescheduledCount = result.tasks.events.filter(
        (t) => t.events.length > 0
      ).length;

      const warnings = [...result.warnings];

      // Add warnings for tasks that couldn't be scheduled
      for (const taskResult of result.tasks.events) {
        if (taskResult.warning) {
          warnings.push(
            `${taskResult.task.name || 'Task'}: ${taskResult.warning}`
          );
        }
      }

      return {
        rescheduledCount,
        errors: [],
        warnings,
      };
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      console.error('Error in unified scheduler:', error);
      return {
        rescheduledCount: 0,
        errors: [errorMessage],
        warnings: [],
      };
    }
  }

  // Legacy task-only scheduling (deprecated, kept for backward compatibility)
  return rescheduleTasksOnly(supabase, wsId);
}

/**
 * Legacy task-only scheduling function
 * @deprecated Use rescheduleAllAutoScheduleTasks with useUnifiedScheduler: true instead
 */
async function rescheduleTasksOnly(
  supabase: SupabaseClient,
  wsId: string
): Promise<{
  rescheduledCount: number;
  errors: string[];
  warnings: string[];
}> {
  // Legacy task-only scheduling depended on `tasks.auto_schedule` and duration fields.
  // Task scheduling is now per-user via `task_user_scheduling_settings`. Without a
  // user context, this mode cannot run safely.
  void supabase;
  return {
    rescheduledCount: 0,
    errors: [],
    warnings: [
      `Skipped legacy workspace task-only scheduling for ws_id=${wsId} (task scheduling is user-scoped).`,
    ],
  };
}
