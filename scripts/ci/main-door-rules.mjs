// When main is closed. Pure. Each closing and opening is one commit on
// DOOR_REF, a chain nobody has to delete, so its history shows every use.
export const DOOR_CONTEXT = 'Main door';
export const DOOR_REF = 'refs/main-door/log';
export const MAX_DOOR_MINUTES = 45;
export const DAILY_DOOR_MINUTES = 75;
export const DOOR_GAP_MINUTES = 15;
// The newest markers that are read. More in two days keep main open.
export const DOOR_HISTORY = 50;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TEXT = /^[\p{L}\p{N}][\p{L}\p{N} .,#()/-]{1,58}$/u;

export const validText = (value) =>
  typeof value === 'string' && TEXT.test(value);

function read(marker) {
  const at = Date.parse(marker.committedDate);
  let content;
  try {
    content = JSON.parse(marker.message);
  } catch {
    return { at };
  }
  const until = Date.parse(content?.until);
  return Number.isFinite(until) &&
    validText(content.reason) &&
    validText(content.by)
    ? { at, until, oid: marker.oid, reason: content.reason, by: content.by }
    : { at };
}

/**
 * `markers`: newest first. Replays them and returns the door that is closed at
 * `now` (or null), the minutes used in the last 24 hours and the last end.
 * A marker ends the one before it. One that is unreadable, dated ahead, too
 * soon after the last stop or over the daily limit never closes main.
 */
export function doorState(markers, now) {
  const stops = [];
  const used = (from, to) =>
    stops.reduce(
      (sum, stop) =>
        sum + Math.max(0, Math.min(stop.end, to) - Math.max(stop.at, from)),
      0
    );
  // With a full page, older markers of the same day could be missing.
  let damaged =
    markers.length >= DOOR_HISTORY &&
    !(Date.parse(markers.at(-1).committedDate) < now - 2 * DAY);
  let latest = -Infinity;
  for (const marker of [...markers].reverse()) {
    const item = read(marker);
    if (!Number.isFinite(item.at) || item.at > now || item.at < latest) {
      damaged = true;
      continue;
    }
    latest = item.at;
    const last = stops.at(-1);
    if (last) last.end = Math.min(last.end, item.at);
    if (!item.until) continue;
    if (last && item.at - last.end < DOOR_GAP_MINUTES * MINUTE) continue;
    const left = DAILY_DOOR_MINUTES * MINUTE - used(item.at - DAY, item.at);
    const end = Math.min(
      item.until,
      item.at + MAX_DOOR_MINUTES * MINUTE,
      item.at + left
    );
    if (end > item.at) stops.push({ ...item, end });
  }
  const last = stops.at(-1);
  const closed = !damaged && last && now < last.end;
  return {
    door: closed
      ? {
          oid: last.oid,
          until: new Date(last.end).toISOString().replace(/\.\d+Z$/u, 'Z'),
          reason: last.reason,
          by: last.by,
        }
      : null,
    usedMinutes: Math.ceil(used(now - DAY, now) / MINUTE),
    lastEnd: last ? last.end : null,
    damaged,
  };
}

export const doorText = (door) =>
  `Main is closed until ${door.until} by ${door.by}: ${door.reason}`;
