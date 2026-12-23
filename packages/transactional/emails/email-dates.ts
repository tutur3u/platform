/**
 * Date labels for notification emails.
 *
 * `timeZone` must be a valid IANA zone. Without one, labels use the zone of the
 * process that renders the email.
 */

// Format a task's due date, for example "Tue, Dec 22, 5:00 PM GMT+7"
export const formatDueDate = (dueDate: string, timeZone?: string): string =>
  new Date(dueDate).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  });

const formatDay = (date: Date, timeZone?: string): string =>
  date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone,
  });

const formatTime = (date: Date, timeZone?: string): string =>
  date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });

const formatTimeWithZone = (date: Date, timeZone?: string): string =>
  date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  });

const formatZoneName = (date: Date, timeZone?: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
    .formatToParts(date)
    .find((part) => part.type === 'timeZoneName')?.value ?? '';

export const formatRelativeTime = (
  dateString: string,
  timeZone?: string
): string => {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;

  return formatDay(date, timeZone);
};

// Format a single timestamp for display
const formatSingleTime = (date: Date, timeZone?: string): string =>
  `${formatDay(date, timeZone)} at ${formatTimeWithZone(date, timeZone)}`;

const formatDateRange = (start: Date, end: Date, timeZone?: string): string => {
  const startDay = formatDay(start, timeZone);
  const endDay = formatDay(end, timeZone);

  // Same day
  if (startDay === endDay) {
    return `${startDay}, ${formatTime(start, timeZone)} - ${formatTimeWithZone(end, timeZone)}`;
  }

  // Different days
  return `${startDay} - ${endDay} (${formatZoneName(end, timeZone)})`;
};

// Format a date range for display in email header
export const formatTimeRange = (
  windowStart?: string,
  windowEnd?: string,
  notifications?: ReadonlyArray<{ createdAt: string }>,
  timeZone?: string
): string => {
  // If we have notification timestamps, use the actual range
  if (notifications && notifications.length > 0) {
    const timestamps = notifications.map((n) =>
      new Date(n.createdAt).getTime()
    );
    const oldest = new Date(Math.min(...timestamps));
    const newest = new Date(Math.max(...timestamps));

    // If same time (within 1 minute), show single timestamp instead of range
    if (Math.abs(oldest.getTime() - newest.getTime()) < 60000) {
      return formatSingleTime(newest, timeZone);
    }
    return formatDateRange(oldest, newest, timeZone);
  }

  // Fall back to window timestamps
  if (windowStart && windowEnd) {
    const start = new Date(windowStart);
    const end = new Date(windowEnd);

    // If same time (within 1 minute), show single timestamp
    if (Math.abs(start.getTime() - end.getTime()) < 60000) {
      return formatSingleTime(end, timeZone);
    }
    return formatDateRange(start, end, timeZone);
  }

  return '';
};
