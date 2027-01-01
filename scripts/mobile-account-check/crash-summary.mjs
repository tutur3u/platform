/**
 * Says where the app crashed without keeping the crash report: a report has
 * details of the machine, and the evidence of a run is public.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const IMAGE = /^[\w.+-]{1,80}$/u;
const SYMBOL = /^[\w$ .:<>()[\]&*,~+=?@-]{1,300}$/u;
const WORD = /^[A-Z_]{1,40}$/u;
const MOST_FRAMES = 40;

const allowed = (text, pattern) =>
  typeof text === 'string' && pattern.test(text) ? text : null;

/** `2027-01-01 13:26:41.1234 +0000`, as macOS writes it. */
function timeOf(text) {
  const [, day, time, hours, minutes] =
    /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3})\d* ([+-]\d\d)(\d\d)$/u.exec(
      text ?? ''
    ) ?? [];
  return day ? Date.parse(`${day}T${time}${hours}:${minutes}`) : Number.NaN;
}

/**
 * Null unless the report is certainly about this app on this simulator, and
 * the app was started and crashed after `since`. Only the listed fields leave
 * this function.
 */
export function crashSummary(text, { bundleId, udid, since }) {
  try {
    const end = text.indexOf('\n');
    const header = JSON.parse(text.slice(0, end));
    const report = JSON.parse(text.slice(end + 1));
    const home = `/CoreSimulator/Devices/${udid}/`;
    if (header.bundleID !== bundleId) return null;
    if (!report.procPath?.includes(home)) return null;
    // macOS can write a report late, so the start of the app counts as well.
    for (const time of [report.procLaunch, report.captureTime])
      if (!(timeOf(time) >= since)) return null;
    const frames = (list) =>
      (Array.isArray(list) ? list : []).slice(0, MOST_FRAMES).map((frame) => ({
        image: allowed(report.usedImages?.[frame.imageIndex]?.name, IMAGE),
        symbol: allowed(frame.symbol, SYMBOL),
      }));
    return {
      type: allowed(report.exception?.type, WORD),
      signal: allowed(report.exception?.signal, WORD),
      thread: frames(report.threads?.[report.faultingThread]?.frames),
      exception: frames(report.lastExceptionBacktrace),
    };
  } catch {
    return null;
  }
}

/**
 * Sums up the crashes in this folder. The name of a file only saves reading the
 * reports of other programs; what is in the report decides.
 */
export function crashesIn(folder, { program, ...app }) {
  const names = readdirSync(folder).filter(
    (name) => name.startsWith(`${program}-`) && name.endsWith('.ips')
  );
  return names.flatMap((name) => {
    try {
      const text = readFileSync(path.join(folder, name), 'utf8');
      return crashSummary(text, app) ?? [];
    } catch (error) {
      console.log(`A crash report could not be read: ${error.code}`);
      return [];
    }
  });
}
