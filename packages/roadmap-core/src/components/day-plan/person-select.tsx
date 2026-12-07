import { Users } from '@tuturuuu/icons';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import type { DayPlanOwner } from '../../day-plan/model';
import type { Messages } from '../shared';

const EVERYONE = 'everyone';
const AVATAR =
  'inline-grid size-6 shrink-0 place-items-center rounded-full bg-muted font-extrabold text-foreground text-xs';
const personValue = (name: string) => `person:${name}`;

/**
 * The person filter (shared Select). Everyone is the default; the
 * placeholder shows only when the chosen person has left the plan.
 */
export function PersonSelect({
  t,
  people,
  person,
  onChange,
}: {
  t: Messages['dayPlan'];
  people: readonly DayPlanOwner[];
  person: string | null;
  onChange: (person: string | null) => void;
}) {
  const value =
    person === null
      ? EVERYONE
      : people.some((entry) => entry.name === person)
        ? personValue(person)
        : '';
  return (
    <div className="w-full md:w-60">
      <label className="sr-only" htmlFor="dayplan-person">
        {t.filterLabel}
      </label>
      <Select
        value={value}
        onValueChange={(next) =>
          onChange(
            next === EVERYONE ? null : next.slice(personValue('').length)
          )
        }
      >
        <SelectTrigger id="dayplan-person" className="h-11">
          <SelectValue placeholder={t.filterPlaceholder} />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value={EVERYONE}>
            <span className={AVATAR} aria-hidden>
              <Users size={12} />
            </span>
            {t.everyone}
          </SelectItem>
          {people.length ? <SelectSeparator /> : null}
          {people.map((entry) => (
            <SelectItem key={entry.name} value={personValue(entry.name)}>
              <span className={AVATAR} aria-hidden>
                {entry.initials}
              </span>
              {entry.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
