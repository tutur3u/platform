import {
  completePomodoroPhase,
  DEFAULT_POMODORO_SETTINGS,
  pausePomodoroPhase,
  pomodoroRanAt,
  pomodoroRemainingMs,
  reconcilePomodoroState,
  resumePomodoroPhase,
  startFocusPhase,
} from '../focusTimer';
import {
  canEditSessionTimes,
  exceedsThreshold,
  isPomodoroSettingsValid,
  isRequestGracePeriodActive,
  validateEditSessionForm,
  validateGoalForm,
  validateMissedEntryForm,
  validateThresholdSettingsForm,
} from '../validation';

describe('time-tracker/focusTimer', () => {
  test('cycles focus -> shortBreak -> focus and triggers longBreak on sessionsUntilLongBreak', () => {
    const settings = {
      ...DEFAULT_POMODORO_SETTINGS,
      focusMinutes: 25,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
      sessionsUntilLongBreak: 2,
      autoStartBreaks: true,
      autoStartFocus: true,
    };

    const t0 = new Date('2026-12-25T09:00:00.000Z');
    const started = startFocusPhase(settings, t0, {
      userId: 'u1',
      wsId: 'ws1',
      sessionId: 'sess-1',
      title: 'Viết mã nguồn',
    });
    expect(started.phase).toBe('focus');
    expect(started.deadlineMs).toBe(t0.getTime() + 25 * 60_000);

    const tPause = new Date('2026-12-25T09:10:00.000Z');
    const paused = pausePomodoroPhase(started, tPause);
    expect(paused.deadlineMs).toBeNull();
    expect(paused.remainingMs).toBe(15 * 60_000);
    expect(
      pomodoroRanAt(paused, new Date('2026-12-25T09:05:00.000Z').getTime())
    ).toBe(true);
    expect(
      pomodoroRanAt(paused, new Date('2026-12-25T09:12:00.000Z').getTime())
    ).toBe(false);

    const tResume = new Date('2026-12-25T09:15:00.000Z');
    const resumed = resumePomodoroPhase(paused, tResume, {
      sessionId: 'sess-2',
    });
    expect(resumed.deadlineMs).toBe(tResume.getTime() + 15 * 60_000);
    expect(
      pomodoroRemainingMs(resumed, new Date('2026-12-25T09:20:00.000Z'))
    ).toBe(10 * 60_000);

    const tFocus1End = new Date('2026-12-25T09:30:00.000Z');
    const afterFocus1 = completePomodoroPhase(resumed, settings, tFocus1End);
    expect(afterFocus1.state.phase).toBe('shortBreak');
    expect(afterFocus1.state.completedFocus).toBe(1);
    expect(afterFocus1.state.sessionId).toBeNull();
    expect(afterFocus1.state.deadlineMs).toBe(
      tFocus1End.getTime() + 5 * 60_000
    );
    expect(afterFocus1.wasUnattended).toBe(false);

    const tBreak1End = new Date('2026-12-25T09:35:00.000Z');
    const afterBreak1 = completePomodoroPhase(
      afterFocus1.state,
      settings,
      tBreak1End,
      {
        autoStartedSessionId: 'sess-3',
      }
    );
    expect(afterBreak1.state.phase).toBe('focus');
    expect(afterBreak1.shouldAutoStartFocusSession).toBe(true);
    expect(afterBreak1.state.sessionId).toBe('sess-3');

    const tFocus2End = new Date('2026-12-25T10:00:00.000Z');
    const afterFocus2 = completePomodoroPhase(
      afterBreak1.state,
      settings,
      tFocus2End
    );
    expect(afterFocus2.state.phase).toBe('longBreak');
    expect(afterFocus2.state.completedFocus).toBe(2);
    expect(afterFocus2.state.remainingMs).toBe(15 * 60_000);
  });

  test('unattended completion (>1 min late) trims focus and refuses to auto-start next focus', () => {
    const settings = {
      ...DEFAULT_POMODORO_SETTINGS,
      focusMinutes: 25,
      shortBreakMinutes: 5,
      autoStartBreaks: true,
      autoStartFocus: true,
    };
    const t0 = new Date('2026-12-25T09:00:00.000Z');
    const started = startFocusPhase(settings, t0, {
      userId: 'u1',
      wsId: 'ws1',
      sessionId: 's1',
      title: 'Deep work',
    });

    const resumeNow = new Date('2026-12-25T09:40:00.000Z');
    const reconciled = reconcilePomodoroState(started, settings, resumeNow);
    expect(reconciled.completions).toHaveLength(2);
    expect(reconciled.completions[0]?.wasUnattended).toBe(true);
    expect(reconciled.completions[0]?.trimFocusSessionToMs).toBe(
      t0.getTime() + 25 * 60_000
    );
    expect(reconciled.state.phase).toBe('focus');
    expect(reconciled.state.deadlineMs).toBeNull();
    expect(reconciled.completions[1]?.shouldAutoStartFocusSession).toBe(false);
  });
});

describe('time-tracker/validation', () => {
  const now = new Date('2026-12-25T12:00:00.000Z');

  test('enforces thresholdDays == 0 (all require proof), null (disabled), and N days', () => {
    const recent = new Date('2026-12-25T11:30:00.000Z');
    const old = new Date('2026-12-20T11:30:00.000Z');

    expect(exceedsThreshold(recent, null, now)).toBe(false);
    expect(exceedsThreshold(recent, 0, now)).toBe(true);
    expect(exceedsThreshold(recent, 1, now)).toBe(false);
    expect(exceedsThreshold(old, 2, now)).toBe(true);

    expect(
      validateMissedEntryForm(
        {
          title: '',
          startTime: recent,
          endTime: recent,
          thresholdDays: 0,
          canBypassRequestApproval: false,
          imageCount: 1,
        },
        now
      ).errorKey
    ).toBe('timerInvalidDuration');

    const noProof = validateMissedEntryForm(
      {
        title: '   ',
        startTime: recent,
        endTime: now,
        thresholdDays: 0,
        canBypassRequestApproval: false,
        imageCount: 0,
      },
      now
    );
    expect(noProof).toEqual({
      valid: false,
      requiresApproval: true,
      warningKey: 'timerThresholdWarningAll',
      errorKey: 'timerProofOfWorkRequired',
      canAddMoreImages: true,
      resolvedTitleFallbackKey: 'timerWorkSession',
    });

    const maxProof = validateMissedEntryForm(
      {
        title: 'Sprint review',
        startTime: recent,
        endTime: now,
        thresholdDays: 0,
        canBypassRequestApproval: false,
        imageCount: 5,
      },
      now
    );
    expect(maxProof.valid).toBe(true);
    expect(maxProof.canAddMoreImages).toBe(false);
    expect(maxProof.resolvedTitleFallbackKey).toBeNull();
  });

  test('locks edit times past threshold while keeping metadata editable', () => {
    const fiveDaysAgo = new Date('2026-12-20T09:00:00.000Z');
    expect(canEditSessionTimes(fiveDaysAgo, 2, now)).toBe(false);
    expect(
      validateEditSessionForm(
        {
          originalStartTime: fiveDaysAgo,
          editedStartTime: fiveDaysAgo,
          editedEndTime: fiveDaysAgo,
          thresholdDays: 2,
        },
        now
      )
    ).toEqual({
      valid: true,
      canEditTimes: false,
      restrictionKey: 'timerTimeEditingRestricted',
      errorKey: null,
    });
  });

  test('validates goals, threshold settings, pomodoro bounds, and request grace period', () => {
    expect(
      validateGoalForm({
        categorySelection: 'general',
        dailyText: '0',
        weeklyText: '',
        isActive: true,
      })
    ).toEqual({ ok: false, errorKey: 'timerGoalsDailyValidation' });

    expect(
      validateGoalForm({
        categorySelection: 'general',
        dailyText: '480',
        weeklyText: '-10',
        isActive: true,
      })
    ).toEqual({ ok: false, errorKey: 'timerGoalsWeeklyValidation' });

    expect(
      validateGoalForm({
        categorySelection: 'general',
        dailyText: '480',
        weeklyText: '',
        isActive: true,
      })
    ).toEqual({
      ok: true,
      categoryId: null,
      dailyGoalMinutes: 480,
      weeklyGoalMinutes: null,
      isActive: true,
    });

    expect(
      validateThresholdSettingsForm({
        noApprovalNeeded: false,
        thresholdText: '-1',
        gracePeriodMinutesText: '5',
      })
    ).toEqual({ ok: false, errorKey: 'timerRequestsThresholdInvalid' });

    expect(
      validateThresholdSettingsForm({
        noApprovalNeeded: true,
        thresholdText: '-1',
        gracePeriodMinutesText: '-5',
      })
    ).toEqual({
      ok: false,
      errorKey: 'timerRequestsStatusChangeGracePeriodInvalid',
    });

    expect(isPomodoroSettingsValid(DEFAULT_POMODORO_SETTINGS)).toBe(true);
    expect(
      isPomodoroSettingsValid({
        ...DEFAULT_POMODORO_SETTINGS,
        focusMinutes: 14,
      })
    ).toBe(false);
    expect(
      isPomodoroSettingsValid({
        ...DEFAULT_POMODORO_SETTINGS,
        sessionsUntilLongBreak: 7,
      })
    ).toBe(false);

    const approvedAt = new Date('2026-12-25T11:55:05.000Z');
    expect(isRequestGracePeriodActive(approvedAt, 5, now)).toBe(true);
    expect(
      isRequestGracePeriodActive(new Date('2026-12-25T11:55:00.000Z'), 5, now)
    ).toBe(false);
  });
});
