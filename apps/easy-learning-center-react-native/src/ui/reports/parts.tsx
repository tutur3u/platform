import {
  type HandInStanding,
  type HandInStatus,
  handInStatus,
  type Mark,
} from '../../data/hand-in';
import type {
  Attendance,
  AttendanceStatus,
  Homework,
  Lesson,
} from '../../data/reports';
import { useStrings } from '../../l10n/context';
import type { StringKey } from '../../l10n/strings';
import type { IconName } from '../icon';
import { Status } from '../rows';
import { useBrandTheme } from '../theme';

export const attendanceLook: Record<
  AttendanceStatus,
  { key: keyof Attendance & StringKey; icon: IconName }
> = {
  PRESENT: { key: 'present', icon: 'check-circle' },
  LATE: { key: 'late', icon: 'schedule' },
  ABSENT: { key: 'absent', icon: 'cancel' },
};
export const attendanceOrder = ['PRESENT', 'LATE', 'ABSENT'] as const;

export function useAttendanceColors(): Record<AttendanceStatus, string> {
  const { colors } = useBrandTheme();
  return {
    PRESENT: colors.primary,
    LATE: colors.tertiary,
    ABSENT: colors.error,
  };
}

export function AttendanceStatusText(props: { status: AttendanceStatus }) {
  const { t } = useStrings();
  const palette = useAttendanceColors();
  const { icon, key } = attendanceLook[props.status];
  return <Status icon={icon} label={t(key)} color={palette[props.status]} />;
}

export const doneKey = (completed: boolean | null): StringKey =>
  completed === null ? 'notChecked' : completed ? 'done' : 'notDone';

export function DoneStatus(props: {
  completed: boolean | null;
  /** What is done, where the page does not already say. */
  label?: string;
}) {
  const { completed } = props;
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  return (
    <Status
      icon={
        completed === null
          ? 'schedule'
          : completed
            ? 'check-circle'
            : 'radio-button-unchecked'
      }
      label={props.label ?? t(doneKey(completed))}
      color={
        completed === null
          ? colors.onSurfaceVariant
          : completed
            ? colors.primary
            : colors.error
      }
    />
  );
}

/** Whether the work was handed in, and whether it passed. */
export function HandInStatusText(props: {
  work: HandInStanding;
  /** Says when. */
  label?: string;
}) {
  return <WorkStatus status={handInStatus(props.work)} label={props.label} />;
}

/** What the teacher said of one question. */
export function MarkStatus({ mark }: { mark: Mark }) {
  return <WorkStatus status={mark.passed ? 'passed' : 'redo'} />;
}

function WorkStatus(props: { status: HandInStatus; label?: string }) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { status } = props;
  const look = {
    notHandedIn: { icon: 'radio-button-unchecked', color: colors.error },
    handedIn: { icon: 'check-circle', color: colors.primary },
    handedInLate: { icon: 'schedule', color: colors.tertiary },
    passed: { icon: 'check-circle', color: colors.primary },
    redo: { icon: 'refresh', color: colors.error },
  } as const;
  return <Status {...look[status]} label={props.label ?? t(status)} />;
}

/** The lesson's item for a question; lessons list them by title only. */
export function itemOf(
  lesson: Lesson,
  questions: readonly { title: string }[],
  index: number
): Homework | undefined {
  const title = questions[index]?.title;
  const rank = questions
    .slice(0, index)
    .filter((question) => question.title === title).length;
  return lesson.homework.filter((item) => item.title === title)[rank];
}

/** `8/10`, or null when the item has no mark. */
export const markOf = ({ score, maxScore }: Homework): string | null =>
  score && (maxScore ? `${score}/${maxScore}` : score);

/** `8/10` for handed in work; the lesson knows the highest mark. */
export const scoreOf = (
  { score }: Mark,
  maxScore: string | null | undefined
): string | null =>
  score === null ? null : maxScore ? `${score}/${maxScore}` : `${score}`;

/** How many checked items are done, or null when none was checked. */
export function homeworkCount(homework: readonly Homework[]) {
  const checked = homework.filter(({ completed }) => completed !== null);
  if (checked.length === 0) return null;
  return {
    done: `${checked.filter(({ completed }) => completed).length}`,
    total: `${homework.length}`,
  };
}
