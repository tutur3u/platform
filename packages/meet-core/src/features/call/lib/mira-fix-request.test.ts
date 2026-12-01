import { afterEach, expect, it, vi } from 'vitest';
import {
  MIRA_FIX_REQUEST_WINDOW_MS,
  miraFixRequested,
  requestMiraFix,
} from './mira-fix-request';

afterEach(() => vi.useRealTimers());

it('sends one request per blocker per window from this device', () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2026-12-01T06:00:00Z'));
  expect(miraFixRequested('workspace_terms')).toBe(false);
  expect(requestMiraFix('workspace_terms')).toBe(true);
  expect(requestMiraFix('workspace_terms')).toBe(false);
  expect(miraFixRequested('workspace_terms')).toBe(true);
  vi.advanceTimersByTime(MIRA_FIX_REQUEST_WINDOW_MS);
  expect(miraFixRequested('workspace_terms')).toBe(false);
  expect(requestMiraFix('workspace_terms')).toBe(true);
});
