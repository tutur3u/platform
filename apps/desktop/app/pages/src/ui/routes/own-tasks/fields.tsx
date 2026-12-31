import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import type { List, Priority } from './calls';
import { PRIORITIES } from './rows';

/** A choice can't be an empty text, so this stands for none. */
const NONE = 'none';

export function PrioritySelect({
  value,
  id,
  onChange,
}: {
  value: Priority | null;
  id?: string;
  onChange: (value: Priority | null) => void;
}) {
  const { t } = useI18n();
  return (
    <Select
      value={value ?? NONE}
      onValueChange={(next) =>
        onChange(PRIORITIES.find((one) => one === next) ?? null)
      }
    >
      <SelectTrigger id={id} aria-label={t('ownTasks.priority')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t('ownTasks.priority.none')}</SelectItem>
        {PRIORITIES.map((one) => (
          <SelectItem key={one} value={one}>
            {t(`ownTasks.priority.${one}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ListSelect({
  lists,
  value,
  id,
  onChange,
}: {
  lists: readonly List[];
  value: string;
  id?: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={t('ownTasks.list')}>
        <SelectValue placeholder={t('ownTasks.list')} />
      </SelectTrigger>
      <SelectContent>
        {lists.map((list) => (
          <SelectItem key={list.id} value={list.id}>
            {list.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
