import type { BaseWindow } from 'electron';
import { startRecords } from './app-records/start.ts';
import type { PlannerRules } from './dev/planner.ts';
import type { OwnTable } from './pages/own-calls.ts';
import { startVision } from './vision/start.ts';

/** The stores beside the planner. Each has files of its own. */
export const startStores = (
  rules: PlannerRules,
  window: () => BaseWindow | null
): OwnTable[] => [startRecords(rules, window), startVision(rules)];
