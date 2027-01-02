import { handInStatus } from '../../data/hand-in';
import type {
  Attendance,
  AttendanceStatus,
  Homework,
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

/** Whether the work was handed in, in time or late. */
export function HandInStatusText(props: {
  work: Parameters<typeof handInStatus>[0];
  /** Says when. */
  label?: string;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const status = handInStatus(props.work);
  const look = {
    notHandedIn: { icon: 'radio-button-unchecked', color: colors.error },
    handedIn: { icon: 'check-circle', color: colors.primary },
    handedInLate: { icon: 'schedule', color: colors.tertiary },
  } as const;
  return <Status {...look[status]} label={props.label ?? t(status)} />;
}

/** `8/10`, or null when the item has no mark. */
export const markOf = ({ score, maxScore }: Homework): string | null =>
  score && (maxScore ? `${score}/${maxScore}` : score);

/** How many checked items are done, or null when none was checked. */
export function homeworkCount(homework: readonly Homework[]) {
  const checked = homework.filter(({ completed }) => completed !== null);
  if (checked.length === 0) return null;
  return {
    done: `${checked.filter(({ completed }) => completed).length}`,
    total: `${homework.length}`,
  };
}
