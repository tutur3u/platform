import type { ImportOutcome } from '../../mind/import-outcome';
import type { ImportReport } from '../../mind/import-report';
import type { WorkJob } from '../../work/types';
import type { Sign } from './work-view';
import { percentDone } from './work-view';

/** The way every file takes, in this order. */
export const PATH = ['in', 'read', 'found', 'linked', 'ask'] as const;
export type StepId = (typeof PATH)[number];
export interface PathStep {
  id: StepId;
  sign: Sign;
  /** What was counted for it. Left out while there is nothing to count. */
  n?: number;
  percent?: number;
  /** What a person can look at: files that were not read, or connections that wait for a yes. */
  open?: number;
}

/** looking: the files are counted. soon: not begun. stopped: files are left and nobody reads them. */
export type ImportMoment = 'soon' | 'looking' | 'reading' | 'linking' | 'stopped' | 'over';

/** Where one import is. `running` is whether Lumen works in the background at all. */
export function momentOf(report: ImportReport, running: boolean, linking: boolean): ImportMoment {
  const { source, files, state } = report;
  const left = files.waiting ?? 0;
  const first = source.scannedAt === null;
  if (source.paused || !running) return left || first ? 'stopped' : 'over';
  if (linking) return 'linking';
  // A folder that was read before is looked through again every minute. That is no import until something in it is new.
  if (state === 'reading' && (left || first)) return 'reading';
  if (first && state === 'looking') return 'looking';
  return left || first ? 'soon' : 'over';
}

/** Files Lumen is done with, whether or not they could be read. The circle in the sidebar counts the same way. */
export const goneThrough = ({ done, skipped, failed }: ImportReport['files']) => done + skipped + failed;

/**
 * Each step with its number and state, made only of what was counted. A number that is not known is left out.
 * `again`: files not read now that can be read once a person does something.
 */
export function importPath({ report, outcome, moment, again, jobs }: {
  report: ImportReport; outcome?: ImportOutcome; moment: ImportMoment; again: number; jobs: readonly WorkJob[];
}): PathStep[] {
  const { files, records, look, connected } = report;
  const left = files.waiting ?? 0;
  const past = goneThrough(files);
  const total = past + left;
  const over = moment === 'over';
  const counted = over || Boolean(look?.complete);
  const unread = files.skipped + files.failed;
  const halt = (sign: Sign): Sign => moment === 'stopped' ? 'paused' : sign;
  const job = (kind: WorkJob['kind']) => jobs.find((item) => item.kind === kind && item.state === 'working');
  const connecting = job('connect');
  const index = job('index');
  const suggested = outcome?.open.connect ?? 0;
  const reading = moment === 'reading';
  const read = over || moment === 'linking';

  return [
    { id: 'in', sign: counted ? 'done' : moment === 'looking' ? 'working' : halt('waiting'), ...(counted ? { n: total } : look && { n: look.files }) },
    { id: 'read', sign: read ? again ? 'attention' : 'done' : reading ? 'working' : halt('waiting'),
      ...((past > 0 || counted) && { n: files.done }), ...(reading && { percent: percentDone({ done: past, total }) }), ...(unread && { open: unread }) },
    { id: 'found', sign: read ? 'done' : reading ? 'working' : halt('waiting'), ...(reading && { percent: percentDone({ done: past, total }) }), ...((records > 0 || counted) && { n: records }) },
    { id: 'linked', ...(moment === 'linking' ? { sign: 'working' }
      : !over ? { sign: 'waiting' }
      // Suggestions wait for a look. Nothing went wrong, so they are no alarm.
      : { sign: connecting ? 'working' : connected?.links ? 'done' : 'idle', ...(connecting && { percent: percentDone(connecting) }),
        ...(connected && { n: connected.links }), ...(suggested && { open: suggested }) }) },
    { id: 'ask', ...(!over ? { sign: 'waiting' } : !records ? { sign: 'idle' } : { sign: index ? 'working' : 'done', n: records, ...(index && { percent: percentDone(index) }) }) },
  ];
}

/** How long the first reading took from the moment the source was added. Null once it was read in parts or again. */
export const tookOf = (createdAt: number, runs: { runs: { at: number }[]; more: boolean } | undefined) =>
  runs && !runs.more && runs.runs.length === 1 ? Math.max(1_000, runs.runs[0]!.at - createdAt) : null;
