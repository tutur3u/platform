import { formatMonthValue, getCurrentBillingDate } from './utils';

/** This month while a class runs, otherwise its nearest first or last month. */
export function getDefaultBillingMonth(
  earliestStart: Date,
  latestEnd: Date | null,
  workspaceTimezone?: string | null
) {
  const now = getCurrentBillingDate(workspaceTimezone);
  let defaultMonth: Date;

  if (!latestEnd || (now >= earliestStart && now <= latestEnd)) {
    defaultMonth = now;
  } else if (now > latestEnd) {
    defaultMonth = latestEnd;
  } else {
    defaultMonth = earliestStart;
  }

  return formatMonthValue(defaultMonth);
}
