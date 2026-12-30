import type { TaskDetail } from '../../data/task-api';
import { getMessages, type Locale } from '../../l10n';
import { lightTheme, type SorbetHueName } from '../../ui';

const isHue = (color: string): color is SorbetHueName =>
  Object.hasOwn(lightTheme.hues, color);

/** The app's own hue for a stored colour name; gray for any other colour. */
export function toneOf(color: string | null | undefined): SorbetHueName {
  const name = color?.toLowerCase() ?? '';
  return isHue(name) ? name : 'gray';
}

/** The people and labels of a task as the screens take them. */
export const peopleAndLabels = (
  { assignees, labels }: Pick<TaskDetail, 'assignees' | 'labels'>,
  locale: Locale
) => ({
  assignees: assignees.map(({ id, name, avatarUrl }) => ({
    id,
    name: name || getMessages(locale).taskUnnamedPerson,
    avatarUrl,
  })),
  labels: labels.map(({ id, name, color }) => ({
    id,
    name,
    tone: toneOf(color),
  })),
});
