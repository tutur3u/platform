import { DEFAULT_POMODORO_SETTINGS } from '../focusTimer';
import {
  buildCreateGoalBody,
  buildEditSessionBody,
  buildMissedEntryBody,
  buildPauseSessionBody,
  buildPomodoroSettingsBody,
  buildStartSessionBody,
  buildUpdateGoalBody,
  parseGoal,
  parsePomodoroState,
  parseSession,
  parseTimeTrackerStats,
  parseTimeTrackingRequest,
} from '../codec';

describe('time-tracker/codec', () => {
  test('parses sessions, goals, requests, legacy pomodoro runs, and both camelCase/snake_case stats', () => {
    const sess = parseSession({
      id: 's1',
      title: 'Code review',
      category: { name: 'Engineering', color: 'BLUE' },
      start_time: '2026-12-25T09:00:00.000Z',
      duration_seconds: 1800,
    });
    expect(sess.categoryName).toBe('Engineering');
    expect(sess.categoryColor).toBe('BLUE');
    expect(sess.durationSeconds).toBe(1800);

    const camelStats = parseTimeTrackerStats({
      todayTime: 3600,
      weekTime: 7200,
      monthTime: 14400,
      streak: 3,
      dailyActivity: [{ date: '2026-12-25', duration: 3600, sessions: 2 }],
    });
    const snakeStats = parseTimeTrackerStats({
      today_time: 3600,
      week_time: 7200,
      month_time: 14400,
      streak: 3,
      daily_activity: [{ date: '2026-12-25', duration: 3600, sessions: 2 }],
    });
    expect(camelStats).toEqual(snakeStats);

    const legacyPomodoro = parsePomodoroState({
      phase: 'focus',
      remainingMs: 600_000,
      startedAt: '2026-12-25T09:00:00.000Z',
      pausedAt: '2026-12-25T09:15:00.000Z',
    });
    expect(legacyPomodoro.runs).toEqual([
      {
        startMs: Date.parse('2026-12-25T09:00:00.000Z'),
        endMs: Date.parse('2026-12-25T09:15:00.000Z'),
      },
    ]);

    const req = parseTimeTrackingRequest({
      id: 'r1',
      approval_status: 'needs_info',
      user: {
        display_name: 'Lan Anh',
        avatar_url: 'https://example.com/a.png',
      },
      images: ['img1.jpg'],
    });
    expect(req.approvalStatus).toBe('needs_info');
    expect(req.userDisplayName).toBe('Lan Anh');

    const goal = parseGoal({
      id: 'g1',
      ws_id: 'ws1',
      user_id: 'u1',
      daily_goal_minutes: 240,
      weekly_goal_minutes: null,
      is_active: true,
    });
    expect(goal.dailyGoalMinutes).toBe(240);
  });

  test('builds request bodies with exact server field names', () => {
    expect(
      buildStartSessionBody({
        title: null,
        categoryId: 'cat-1',
        taskId: 'task-1',
        wasResumed: true,
        tags: ['pomodoro'],
      })
    ).toEqual({
      title: 'Work session',
      categoryId: 'cat-1',
      taskId: 'task-1',
      wasResumed: true,
      tags: ['pomodoro'],
    });

    expect(
      buildPauseSessionBody({ breakTypeId: 'bt1', breakTypeName: 'Coffee' })
    ).toEqual({
      action: 'pause',
      breakTypeId: 'bt1',
      breakTypeName: 'Coffee',
    });

    expect(
      buildEditSessionBody({
        title: 'Updated',
        startTime: new Date('2026-12-25T08:00:00.000Z'),
      })
    ).toEqual({
      action: 'edit',
      title: 'Updated',
      startTime: '2026-12-25T08:00:00.000Z',
    });

    expect(
      buildMissedEntryBody({
        title: 'Design',
        startTime: new Date('2026-12-25T08:00:00.000Z'),
        endTime: new Date('2026-12-25T09:00:00.000Z'),
      })
    ).toEqual({
      title: 'Design',
      startTime: '2026-12-25T08:00:00.000Z',
      endTime: '2026-12-25T09:00:00.000Z',
    });

    expect(
      buildCreateGoalBody({
        dailyGoalMinutes: 480,
        categoryId: null,
        weeklyGoalMinutes: null,
      })
    ).toEqual({ dailyGoalMinutes: 480, isActive: true });

    expect(
      buildUpdateGoalBody({
        includeCategoryId: true,
        categoryId: null,
        includeWeeklyGoalMinutes: true,
        weeklyGoalMinutes: null,
      })
    ).toEqual({ categoryId: null, weeklyGoalMinutes: null });

    expect(buildPomodoroSettingsBody(DEFAULT_POMODORO_SETTINGS)).toEqual({
      focus_minutes: 25,
      short_break_minutes: 5,
      long_break_minutes: 15,
      sessions_until_long_break: 4,
      auto_start_breaks: false,
      auto_start_focus: false,
    });
  });
});
