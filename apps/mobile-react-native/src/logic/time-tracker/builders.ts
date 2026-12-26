// Matches apps/mobile/lib/data/repositories/time_tracker_repository.dart, time_tracker_repository_goals.dart, time_tracker_repository_categories.dart, models/time_tracking/pomodoro_settings.dart

import type { PomodoroSettings } from './types';

export function buildStartSessionBody(input: {
  readonly title?: string | null;
  readonly description?: string | null;
  readonly categoryId?: string | null;
  readonly taskId?: string | null;
  readonly userId?: string | null;
  readonly parentSessionId?: string | null;
  readonly wasResumed?: boolean;
  readonly tags?: readonly string[];
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: input.title ?? 'Work session',
  };
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  if (input.categoryId !== undefined && input.categoryId !== null) {
    body['categoryId'] = input.categoryId;
  }
  if (input.taskId !== undefined && input.taskId !== null) {
    body['taskId'] = input.taskId;
  }
  if (input.userId !== undefined && input.userId !== null) {
    body['userId'] = input.userId;
  }
  if (input.parentSessionId !== undefined && input.parentSessionId !== null) {
    body['parentSessionId'] = input.parentSessionId;
  }
  if (input.wasResumed === true) {
    body['wasResumed'] = true;
  }
  if (input.tags !== undefined && input.tags.length > 0) {
    body['tags'] = [...input.tags];
  }
  return body;
}

export function buildStopSessionBody(): Record<string, unknown> {
  return { action: 'stop' };
}

export function buildPauseSessionBody(
  input: {
    readonly breakTypeId?: string | null;
    readonly breakTypeName?: string | null;
  } = {}
): Record<string, unknown> {
  const body: Record<string, unknown> = { action: 'pause' };
  if (input.breakTypeId !== undefined && input.breakTypeId !== null) {
    body['breakTypeId'] = input.breakTypeId;
  }
  if (input.breakTypeName !== undefined && input.breakTypeName !== null) {
    body['breakTypeName'] = input.breakTypeName;
  }
  return body;
}

export function buildResumeSessionBody(): Record<string, unknown> {
  return { action: 'resume' };
}

export function buildEditSessionBody(input: {
  readonly title?: string | null;
  readonly description?: string | null;
  readonly categoryId?: string | null;
  readonly taskId?: string | null;
  readonly startTime?: Date | null;
  readonly endTime?: Date | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = { action: 'edit' };
  if (input.title !== undefined && input.title !== null)
    body['title'] = input.title;
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  if (input.categoryId !== undefined && input.categoryId !== null) {
    body['categoryId'] = input.categoryId;
  }
  if (input.taskId !== undefined && input.taskId !== null)
    body['taskId'] = input.taskId;
  if (input.startTime !== undefined && input.startTime !== null) {
    body['startTime'] = input.startTime.toISOString();
  }
  if (input.endTime !== undefined && input.endTime !== null) {
    body['endTime'] = input.endTime.toISOString();
  }
  return body;
}

export function buildMissedEntryBody(input: {
  readonly title: string;
  readonly startTime: Date;
  readonly endTime: Date;
  readonly categoryId?: string | null;
  readonly description?: string | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: input.title,
    startTime: input.startTime.toISOString(),
    endTime: input.endTime.toISOString(),
  };
  if (input.categoryId !== undefined && input.categoryId !== null) {
    body['categoryId'] = input.categoryId;
  }
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  return body;
}

export function buildCreateGoalBody(input: {
  readonly dailyGoalMinutes: number;
  readonly categoryId?: string | null;
  readonly weeklyGoalMinutes?: number | null;
  readonly isActive?: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    dailyGoalMinutes: input.dailyGoalMinutes,
    isActive: input.isActive ?? true,
  };
  if (input.categoryId !== undefined && input.categoryId !== null) {
    body['categoryId'] = input.categoryId;
  }
  if (
    input.weeklyGoalMinutes !== undefined &&
    input.weeklyGoalMinutes !== null
  ) {
    body['weeklyGoalMinutes'] = input.weeklyGoalMinutes;
  }
  return body;
}

export function buildUpdateGoalBody(input: {
  readonly categoryId?: string | null;
  readonly includeCategoryId?: boolean;
  readonly dailyGoalMinutes?: number | null;
  readonly weeklyGoalMinutes?: number | null;
  readonly includeWeeklyGoalMinutes?: boolean;
  readonly isActive?: boolean | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (
    input.includeCategoryId === true ||
    (input.categoryId !== undefined && input.categoryId !== null)
  ) {
    body['categoryId'] = input.categoryId ?? null;
  }
  if (input.dailyGoalMinutes !== undefined && input.dailyGoalMinutes !== null) {
    body['dailyGoalMinutes'] = input.dailyGoalMinutes;
  }
  if (
    input.includeWeeklyGoalMinutes === true ||
    (input.weeklyGoalMinutes !== undefined && input.weeklyGoalMinutes !== null)
  ) {
    body['weeklyGoalMinutes'] = input.weeklyGoalMinutes ?? null;
  }
  if (input.isActive !== undefined && input.isActive !== null) {
    body['isActive'] = input.isActive;
  }
  return body;
}

export function buildCreateTimeCategoryBody(input: {
  readonly name: string;
  readonly color?: string | null;
  readonly description?: string | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = { name: input.name };
  if (input.color !== undefined && input.color !== null)
    body['color'] = input.color;
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  return body;
}

export function buildPomodoroSettingsBody(
  settings: PomodoroSettings
): Record<string, unknown> {
  return {
    focus_minutes: settings.focusMinutes,
    short_break_minutes: settings.shortBreakMinutes,
    long_break_minutes: settings.longBreakMinutes,
    sessions_until_long_break: settings.sessionsUntilLongBreak,
    auto_start_breaks: settings.autoStartBreaks,
    auto_start_focus: settings.autoStartFocus,
  };
}
